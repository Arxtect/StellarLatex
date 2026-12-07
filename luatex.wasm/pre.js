const TEXCACHEROOT = "/tex";
const TEXPKGCACHEROOT = "/tex/pkg";
const WORKROOT = "/work";
const OUTPUTROOT = "/output";
var Module = {};
self.memlog = "";
// Memory when the engine started, restored before a pass when there is no
// format snapshot (see encodeImage).
self.initmem = undefined;
// Memory right after the first pass loaded the format (see texmfmp.c): later
// passes start from it instead of from initmem.
self.fmtsnap = null;
// The compile in progress builds a format: it starts from initmem.
self.buildingFormat = false;
self.mainfile = "main.tex";
self.texlive_endpoint = "https://latex.arxtect.cn/latex6/arxtect_version_20251120/";
self.ctan_mirror = "https://mirrors.ustc.edu.cn/CTAN/";
Module['print'] = function(a) {
    if (a.includes("Package epstopdf Warning: Shell escape feature is not enabled")) {
        // ignore --shell-escape or --enable-write18
        return;
    }
    if (a.startsWith("[WASM ENGINE]")) {
        console.log("[Compile Engine] " + a);
        return;
    }
    const engineIndex = a.indexOf("[WASM ENGINE]");
    if (engineIndex > 0) {
        a = a.substring(0, engineIndex);
    }
    self.memlog += (a + "\n");
};

Module['printErr'] = function(a) {
    if (a.includes("Package epstopdf Warning: Shell escape feature is not enabled")) {
        // ignore --shell-escape or --enable-write18
        return;
    }
    if (a.startsWith("[WASM ENGINE]")) {
        console.log("[Compile Engine] " + a);
        return;
    }
    const engineIndex = a.indexOf("[WASM ENGINE]");
    if (engineIndex > 0) {
        a = a.substring(0, engineIndex);
    }
    self.memlog += (a + "\n");
    console.log("[Compile Engine] " + a);
};
Module['preRun'] = function() {
    FS.mkdir(TEXCACHEROOT);
    FS.mkdir(TEXPKGCACHEROOT);
    FS.mkdir(WORKROOT);
    FS.mkdir(OUTPUTROOT);
};
function _allocate(content) {
    let res = _malloc(content.length);
    HEAPU8.set(new Uint8Array(content), res);
    return res; 
}

// A memory image: what restoreImage() writes back, as runs over memory
// [address, length, kind, value]: kind 0 copies `value` bytes from `data`
// from that offset, kind 1 fills zeros, kind 2 repeats an 8-byte value
// (BigInt). Most of TeX's memory is zeros or tables of one repeated 8-byte
// entry (XeTeX's per-character tables cover all of Unicode), so an image
// holds a fraction of the bytes it restores, and fills are cheaper than
// copies. `segs`: the [address, length] ranges to keep.
var IMAGE_CHUNK = 4096;
function encodeImage(segs) {
    var buf = wasmMemory.buffer;
    var src = new Uint8Array(buf);
    var u32 = new Uint32Array(buf);
    var u64 = new BigUint64Array(buf);
    var runs = [];
    var raw = [];
    var rawTotal = 0;
    var add = function(addr, len, kind, value) {
        var last = runs.length ? runs[runs.length - 1] : null;
        if (last && last[2] === kind && last[0] + last[1] === addr &&
            (kind === 1 || (kind === 2 && last[3] === value))) {
            last[1] += len;
        } else if (last && kind === 0 && last[2] === 0 && last[0] + last[1] === addr) {
            last[1] += len;
            raw.push([addr, len]);
            rawTotal += len;
        } else {
            runs.push([addr, len, kind, kind === 0 ? rawTotal : value]);
            if (kind === 0) {
                raw.push([addr, len]);
                rawTotal += len;
            }
        }
    };
    for (var i = 0; i < segs.length; i++) {
        var a = segs[i][0];
        var end = segs[i][0] + segs[i][1];
        while (a < end) {
            var len = Math.min(IMAGE_CHUNK - (a % IMAGE_CHUNK), end - a);
            var kind = 0;
            var value = 0;
            if (len === IMAGE_CHUNK) { /* aligned whole chunk */
                var w = a >> 2;
                var n = len >> 2;
                var k = 0;
                while (k < n && u32[w + k] === 0) {
                    k++;
                }
                if (k === n) {
                    kind = 1;
                } else {
                    k = 2;
                    while (k < n && u32[w + k] === u32[w + k - 2]) {
                        k++;
                    }
                    if (k === n) {
                        kind = 2;
                        value = u64[a >> 3];
                    }
                }
            }
            add(a, len, kind, value);
            a += len;
        }
    }
    var data = new Uint8Array(rawTotal);
    var at = 0;
    for (var r = 0; r < raw.length; r++) {
        data.set(src.subarray(raw[r][0], raw[r][0] + raw[r][1]), at);
        at += raw[r][1];
    }
    return { runs: runs, data: data, bytes: data.length };
}

function restoreImage(img) {
    var buf = wasmMemory.buffer;
    var dst = new Uint8Array(buf);
    var u64 = null;
    for (var i = 0; i < img.runs.length; i++) {
        var run = img.runs[i];
        if (run[2] === 0) {
            dst.set(img.data.subarray(run[3], run[3] + run[1]), run[0]);
        } else if (run[2] === 1) {
            dst.fill(0, run[0], run[0] + run[1]);
        } else {
            u64 = u64 || new BigUint64Array(buf);
            u64.fill(run[3], run[0] >> 3, (run[0] + run[1]) >> 3);
        }
    }
}

function dumpHeapMemory() {
    return encodeImage([[0, wasmMemory.buffer.byteLength]]);
}

function restoreHeapMemory() {
    // The snapshot holds the command line, main file included, of the pass
    // that saved it (LuaTeX reads it before loading the format).
    var snap = (self.buildingFormat || self.fmtsnapMain !== self.mainfile) ? null : self.fmtsnap;
    if (snap) {
        restoreImage(snap);
    } else if (self.initmem) {
        restoreImage(self.initmem);
    }
}

// Called by the first pass after the format load: memory below the heap top
// `end`, except the ranges [start, end) at `ranges` (unused array space).
function saveFormatSnapshot(ranges, nranges, end) {
    // One snapshot, for the main file compiled last.
    if ((self.fmtsnap && self.fmtsnapMain === self.mainfile) || self.buildingFormat) {
        return;
    }
    var u32 = new Uint32Array(wasmMemory.buffer);
    var skips = [];
    for (var i = 0; i < nranges; i++) {
        var a = u32[(ranges >> 2) + 2 * i];
        var b = u32[(ranges >> 2) + 2 * i + 1];
        if (b > a) {
            skips.push([a, b]);
        }
    }
    skips.sort(function(x, y) { return x[0] - y[0]; });
    var segs = [];
    var pos = 0;
    for (var j = 0; j < skips.length && pos < end; j++) {
        var from = Math.min(skips[j][0], end);
        if (from > pos) {
            segs.push([pos, from - pos]);
        }
        pos = Math.max(pos, skips[j][1]);
    }
    if (end > pos) {
        segs.push([pos, end - pos]);
    }
    self.fmtsnap = encodeImage(segs);
    self.fmtsnapMain = self.mainfile;
}

// What `path` (absolute, or relative to the current directory) is, asked of
// the in-memory file system directly: 1 a regular file, 2 something else,
// 0 nothing; -1 when this can't tell ("." or "..", a link, not MEMFS). TeX
// looks in /output for every file it reads and every \pdffilesize-style
// probe, kpathsea tries several places per lookup, and through the syscalls
// each miss throws and catches a JS exception.
function wasmPathKind(path) {
    if (path === '') {
        return -1;
    }
    if (path.charAt(0) !== '/') {
        path = FS.cwd() + '/' + path;
    }
    var parts = path.split('/');
    var node = FS.root;
    for (var i = 0; i < parts.length; i++) {
        var part = parts[i];
        if (part === '') {
            continue;
        }
        if (part === '.' || part === '..' || node.mount.type !== MEMFS) {
            return -1;
        }
        if (!FS.isDir(node.mode)) {
            return 0;
        }
        var next = null;
        for (var n = FS.nameTable[FS.hashName(node.id, part)]; n; n = n.name_next) {
            if (n.parent.id === node.id && n.name === part) {
                next = n;
                break;
            }
        }
        if (!next) {
            return 0;
        }
        node = FS.isMountpoint(next) ? next.mounted.root : next;
        if (FS.isLink(node.mode)) {
            return -1;
        }
    }
    return FS.isFile(node.mode) ? 1 : 2;
}

function closeFSStreams() {
    for (var i = 0; i < FS.streams.length; i++) {
        var stream = FS.streams[i];
        if (!stream || stream.fd <= 2) {
            continue;
        }
        FS.close(stream);
    }
}

function prepareExecutionContext() {
    self.memlog = ''; // [DEBUG]
    restoreHeapMemory();
    // closeFSStreams();
    FS.chdir(WORKROOT);
    return 0;
}

Module['postRun'] = function() {
    self.postMessage({
        'result': 'ok',
    });
    self.initmem = dumpHeapMemory();
};

function cleanDir(dir) {
    let l = FS.readdir(dir);
    for (let i in l) {
        let item = l[i];
        if (item === "." || item === "..") {
            continue;
        }
        item = dir + "/" + item;
        let fsStat = undefined;
        try {
            fsStat = FS.stat(item);
        } catch (err) {
            console.error("Not able to fsstat " + item);
            continue;
        }
        if (FS.isDir(fsStat.mode)) {
            cleanDir(item);
        } else {
            try {
                FS.unlink(item);
            } catch (err) {
                console.error("Not able to unlink " + item);
            }
        }
    }

    if (dir !== WORKROOT && dir !== TEXCACHEROOT && dir !== TEXPKGCACHEROOT && dir !== OUTPUTROOT && dir !== "/tmp") {
        try {
            FS.rmdir(dir);
        } catch (err) {
            console.error("Not able to top level " + dir);
        }
    }
}

Module['onAbort'] = function() {
    self.memlog += 'Engine crashed';
    self.postMessage({
        'result': 'failed',
        'status': -254,
        'log': self.memlog,
        'cmd': 'compile'
    });
    return;
};

function compileLaTeXRoutine() {
    self.buildingFormat = false;
    prepareExecutionContext();
    closeFSStreams();
    let lastSlash = self.mainfile.lastIndexOf("/");
    let filename = (lastSlash >= 0) ? self.mainfile.substring(lastSlash + 1) : self.mainfile;
    let pdfurl = OUTPUTROOT + "/" + filename.substring(0, filename.lastIndexOf(".")) + ".pdf";
    let synctexurl = OUTPUTROOT + "/" + filename.substring(0, filename.lastIndexOf(".")) + ".synctex.gz";
    FS.writeFile("/tmp/mainfile.txt", self.mainfile);
    const compileLaTeXFunction = cwrap('compileLaTeX', 'number');
    let status = compileLaTeXFunction();
    if (status === 0) {
        if (FS.analyzePath("/tmp/no_compile").exists) {
            FS.unlink("/tmp/no_compile");
            self.postMessage({
                'result': 'ok',
                'status': 0,
                'log': 'not compiled',
                'cmd': 'compile'
            });
        }
        let pdfArrayBuffer = null;
        let synctexArrayBuffer = null;
        try {
            pdfArrayBuffer = FS.readFile(pdfurl, {
                encoding: 'binary'
            });
            synctexArrayBuffer = FS.readFile(synctexurl, {
                encoding: 'binary'
            });
        } catch (err) {
            console.error("Fetch content failed. " + pdfurl);
            status = -253;
            self.postMessage({
                'result': 'failed',
                'status': status,
                'log': self.memlog,
                'cmd': 'compile'
            });
            return;
        }
        self.postMessage({
            'result': 'ok',
            'status': status,
            'log': self.memlog,
            'pdf': pdfArrayBuffer.buffer,
            'synctex': synctexArrayBuffer.buffer,
            'cmd': 'compile'
        }, [pdfArrayBuffer.buffer]);
    } else {
        let pdfArrayBuffer = null;
        let synctexArrayBuffer = null;
        try {
            pdfArrayBuffer = FS.readFile(pdfurl, {
                encoding: 'binary'
            });
            synctexArrayBuffer = FS.readFile(synctexurl, {
                encoding: 'binary'
            });
        } catch (err) {
            console.error("Fetch content failed. " + pdfurl);
            status = -253;
            self.postMessage({
                'result': 'failed',
                'status': status,
                'log': self.memlog,
                'cmd': 'compile'
            });
            return;
        }
        console.error("Compilation failed, with status code " + status);
        self.postMessage({
            'result': 'failed',
            'status': status,
            'log': self.memlog,
            'pdf': pdfArrayBuffer.buffer,
            'synctex': synctexArrayBuffer.buffer,
            'cmd': 'compile'
        }, [pdfArrayBuffer.buffer]);
    }
}

function compileFormatRoutine() {
    self.buildingFormat = true;
    self.fmtsnap = null;
    prepareExecutionContext();
    FS.writeFile("/tmp/mainfile.txt", "*lualatex.ini");
    const compileLaTeXFunction = cwrap('compileLaTeX', 'number');
    let status = compileLaTeXFunction();
    let pdfArrayBuffer = null;
    let pdfurl = OUTPUTROOT + "/lualatex.fmt";
    try {
        pdfArrayBuffer = FS.readFile(pdfurl, {
            encoding: 'binary'
        });
    } catch (err) {
        console.error("Fetch content failed." + pdfurl);
        status = -253;
        self.postMessage({
            'result': 'failed',
            'status': status,
            'log': self.memlog,
            'cmd': 'compile'
        });
        return;
    }
    if (status === 0) {
        self.postMessage({
            'result': 'ok',
            'status': status,
            'log': self.memlog,
            'pdf': pdfArrayBuffer.buffer,
            'cmd': 'compile'
        }, [pdfArrayBuffer.buffer]);
    } else {
        console.error("Compilation format failed, with status code " + status);
        self.postMessage({
            'result': 'failed',
            'status': status,
            'log': self.memlog,
            'pdf': pdfArrayBuffer.buffer,
            'cmd': 'compile'
        }, [pdfArrayBuffer.buffer]);
    }
}

function mkdirRoutine(dirname) {
    try {
        const targetDir = WORKROOT + "/" + dirname;
        if (FS.analyzePath(targetDir).exists) {
            self.postMessage({
                'result': 'ok',
                'cmd': 'mkdir'
            });
            return;
        }
        FS.mkdir(targetDir);
        self.postMessage({
            'result': 'ok',
            'cmd': 'mkdir'
        });
    } catch (err) {
        console.error("Not able to mkdir " + dirname);
        self.postMessage({
            'result': 'failed',
            'cmd': 'mkdir'
        });
    }
}

function writeFileRoutine(filename, content) {
    try {
        FS.writeFile(WORKROOT + "/" + filename, content);
        self.postMessage({
            'result': 'ok',
            'cmd': 'writefile'
        });
    } catch (err) {
        console.error("Unable to write mem file");
        self.postMessage({
            'result': 'failed',
            'cmd': 'writefile'
        });
    }
}

function synctexViewRoutine(pdf_path, tex_path, line, column) {
    const synctexViewFunction = cwrap('synctex_view', 'string', ['string', 'string', 'number', 'number']);
    try {
        let res = synctexViewFunction(pdf_path, tex_path, line, column);
        if (res) { 
            let parts = res.split('\x1F');
            if (parts.length === 7) {
                self.postMessage({
                    'result': 'ok',
                    'page': parseInt(parts[0]),
                    'x': parseFloat(parts[1]),
                    'y': parseFloat(parts[2]),
                    'h': parseFloat(parts[3]),
                    'v': parseFloat(parts[4]),
                    'W': parseFloat(parts[5]),
                    'H': parseFloat(parts[6]),
                    'cmd': 'synctex_view'
                });
                return;
            }
        }
        self.postMessage({
            'result': 'failed',
            'cmd': 'synctex_view'
        });
        return;
    } catch (err) {
        console.error("Unable to run synctex view");
        self.postMessage({
            'result': 'failed',
            'cmd': 'synctex_view'
        });
    }
}

function synctexEditRoutine(pdf_path, page, x, y) {
    const synctexEditFunction = cwrap('synctex_edit', 'string', ['string', 'number', 'number', 'number']);
    try {
        let res = synctexEditFunction(pdf_path, page, x, y);
        if (res) {
            let parts = res.split('\x1F');
            if (parts.length === 3) {
                let file = parts[0];
                let line = parseInt(parts[1]);
                let column = parseInt(parts[2]);
                self.postMessage({
                    'result': 'ok',
                    'file': file,
                    'line': line,
                    'column': column,
                    'cmd': 'synctex_edit'
                });
                return;
            }
        }
        self.postMessage({
            'result': 'failed',
            'cmd': 'synctex_edit'
        });
        return;
    } catch (err) {
        console.error("Unable to run synctex edit");
        self.postMessage({
            'result': 'failed',
            'cmd': 'synctex_edit'
        });
    }
}

function setTexliveEndpoint(url) {
    if(url) {
        if (!url.endsWith("/")) {
            url += '/';
        }
        self.texlive_endpoint = url;
        self.fmtsnap = null;
    }
}

self['onmessage'] = function(ev) {
    let data = ev['data'];
    let cmd = data['cmd'];
    if (cmd === 'compilelatex') {
        compileLaTeXRoutine();
    } else if (cmd === 'compileformat') {
        compileFormatRoutine();
    } else if (cmd === "settexliveurl") {
        setTexliveEndpoint(data['url']);
    } else if (cmd === "mkdir") {
        mkdirRoutine(data['url']);
    } else if (cmd === "writefile") {
        writeFileRoutine(data['url'], data['src']);
    } else if (cmd === "setmainfile") {
        self.mainfile = data['url'];
    } else if (cmd === "grace") {
        console.error("Gracefully Close");
        self.close();
    } else if (cmd === "flushwork") {
        cleanDir(WORKROOT);
    } else if (cmd === "flushbuild") {
        cleanDir(OUTPUTROOT);
        cleanDir("/tmp");
    } else if (cmd == "predownload") {
        // my api
        self.postMessage({
            'result': 'failed',
            'cmd': 'predownload'
        });
    } else if (cmd == "synctex_view") {
        synctexViewRoutine(data['pdfPath'], data['texPath'], data['line'], data['column']);
    } else if (cmd == "synctex_edit") {
        synctexEditRoutine(data['pdfPath'], data['page'], data['x'], data['y']);
    } else {
        console.error("Unknown command " + cmd);
    }
};

let texlive404_cache = {};
let texlive200_cache = {};

function kpse_find_file_impl(nameptr, format, _mustexist) {

    const reqname = UTF8ToString(nameptr);

    if (reqname.includes("/")) {
        return 0;
    }

    const cacheKey = format + "/" + reqname ;

    if (cacheKey in texlive404_cache) {
        return 0;
    }

    if (cacheKey in texlive200_cache) {
        const savepath = texlive200_cache[cacheKey];
        return _allocate(intArrayFromString(savepath));
    }

    
    const remote_url = self.texlive_endpoint + 'luatex/' + cacheKey;
    let xhr = new XMLHttpRequest();
    xhr.open("GET", remote_url, false);
    xhr.timeout = 150000;
    xhr.responseType = "arraybuffer";
    postMessage({
        'cmd': 'engine_compiling_log',
        'level': 'info',
        'message': "Loading resource " + reqname,
    });
    console.log("[Compile Engine] Start downloading texlive file " + remote_url);
    try {
        xhr.send();
    } catch (err) {
        console.log("[Compile Engine] TexLive Download Failed " + remote_url);
        return 0;
    }

    if (xhr.status === 200) {
        let arraybuffer = xhr.response;
        const fileid = xhr.getResponseHeader('fileid');
        const savepath = (format === 99 ? TEXPKGCACHEROOT: TEXCACHEROOT) + "/" + fileid;
        FS.writeFile(savepath, new Uint8Array(arraybuffer));
        texlive200_cache[cacheKey] = savepath;
        return _allocate(intArrayFromString(savepath));

    } else if (xhr.status === 301) {
        console.log("[Compile Engine] TexLive File not exists " + remote_url);
        texlive404_cache[cacheKey] = 1;
        return 0;
    } 
    return 0;
}

let pk404_cache = {};
let pk200_cache = {};

function kpse_find_pk_impl(nameptr, dpi) {
    const reqname = UTF8ToString(nameptr);

    if (reqname.includes("/")) {
        return 0;
    }

    const cacheKey = dpi + "/" + reqname ;

    if (cacheKey in pk404_cache) {
        return 0;
    }

    if (cacheKey in pk200_cache) {
        const savepath = pk200_cache[cacheKey];
        return _allocate(intArrayFromString(savepath));
    }

    const remote_url = self.texlive_endpoint + 'luatex/pk/' + cacheKey;
    let xhr = new XMLHttpRequest();
    xhr.open("GET", remote_url, false);
    xhr.timeout = 150000;
    xhr.responseType = "arraybuffer";
    console.log("[Compile Engine] Start downloading texlive file " + remote_url);
    try {
        xhr.send();
    } catch (err) {
        console.log("[Compile Engine] TexLive Download Failed " + remote_url);
        return 0;
    }

    if (xhr.status === 200) {
        let arraybuffer = xhr.response;
        const pkid = xhr.getResponseHeader('pkid');
        const savepath = TEXCACHEROOT + "/" + pkid;
        FS.writeFile(savepath, new Uint8Array(arraybuffer));
        pk200_cache[cacheKey] = savepath;
        return _allocate(intArrayFromString(savepath));

    } else if (xhr.status === 301) {
        console.log("[Compile Engine] TexLive File not exists " + remote_url);
        pk404_cache[cacheKey] = 1;
        return 0;
    } 
    return 0;

}
