# Worker protocol

Each engine is a Web Worker script: `stellarlatexpdftex.js`,
`stellarlatexxetex.js` or `stellarlatexluatex.js`, with its `.wasm` next to
it. [`js/StellarLatexEngine.js`](../js/StellarLatexEngine.js) wraps the
messages below in promises; use them directly if you write your own wrapper.

The worker handles one message at a time, in order. Send the next request
after the answer to the previous one has arrived.

## File system

| Path        | Holds                                                                  |
| ----------- | ---------------------------------------------------------------------- |
| `/work`     | the project: every path in `mkdir`, `writefile` and `setmainfile` is relative to it |
| `/output`   | what TeX writes: `<main>.pdf`, `<main>.synctex.gz`, `.aux`, `.log`, …  |
| `/tmp`      | caches kept between compiles (file hashes, lookup results)             |
| `/tex`      | TeX Live files downloaded so far                                       |

## Start

After `new Worker(url)`, the worker answers once, without `cmd`:

```js
{ result: 'ok' }        // ready; 'failed' if the engine could not start
```

## Requests

| Message                                               | Answer                                    |
| ----------------------------------------------------- | ----------------------------------------- |
| `{ cmd: 'settexliveurl', url }`                       | none                                      |
| `{ cmd: 'mkdir', url: 'chapters' }`                   | `{ cmd: 'mkdir', result }`                |
| `{ cmd: 'writefile', url: 'main.tex', src }`          | `{ cmd: 'writefile', result }`            |
| `{ cmd: 'setmainfile', url: 'main.tex' }`             | none                                      |
| `{ cmd: 'compilelatex' }`                             | `{ cmd: 'compile', … }`, see below         |
| `{ cmd: 'compileformat' }`                            | `{ cmd: 'compile', … }`, see below         |
| `{ cmd: 'synctex_view', pdfPath, texPath, line, column }` | `{ cmd: 'synctex_view', result, page, x, y, h, v, W, H }` |
| `{ cmd: 'synctex_edit', pdfPath, page, x, y }`        | `{ cmd: 'synctex_edit', result, file, line, column }` |
| `{ cmd: 'flushwork' }`                                | none; removes the project files           |
| `{ cmd: 'flushbuild' }`                               | none; removes `/output` and `/tmp`, so the next compile starts from scratch |
| `{ cmd: 'grace' }`                                    | none; the worker closes itself            |

`result` is `'ok'` or `'failed'`. `src` is a string (written as UTF-8) or a
`Uint8Array`. `mkdir` creates one level; create parents first.

### `compilelatex`

Runs TeX on the main file as many times as the document needs (up to 5),
with BibTeX and makeindex in between when the `.aux`/`.idx` files ask for
them, and answers:

```js
{
  cmd: 'compile',
  result: 'ok' | 'failed',
  status: 0,                // 0 on success; TeX's exit status otherwise
  log: '…',                 // the terminal output of the last pass
  pdf: ArrayBuffer,         // /output/<main>.pdf, when TeX wrote one
  synctex: ArrayBuffer,     // /output/<main>.synctex.gz
}
```

`status` −253 means TeX finished but no PDF was found; −254 means the engine
crashed (start a new worker).

If no project file changed since the last compile, the worker first sends
`{ cmd: 'compile', result: 'ok', status: 0, log: 'not compiled' }` and then
the normal answer with the previous output. Wait for the message whose `log`
is not `'not compiled'`.

### `compileformat`

Builds the engine's LaTeX format (`pdflatex.fmt`, `xelatex.fmt` or
`lualatex.fmt`) from the TeX Live server's files, for hosting your own
server. The answer has the same shape; the format file is in `pdf`.

### SyncTeX

`pdfPath` is the output PDF in the worker, `/output/<main>.pdf`. `texPath` is
the source file relative to the project. Positions are in PDF points from
the top left of the page.

## Progress

While compiling, the worker sends progress messages that are not answers:

```js
{ cmd: 'engine_compiling_log', level: 'info', message: 'Loading resource article.cls' }
```
