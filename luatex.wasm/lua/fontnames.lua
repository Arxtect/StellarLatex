-- Font lookup by name for luaotfload, from the TeX Live server's font list.
--
-- luaotfload finds fonts by name in a database it builds by reading every
-- font file in TeX Live and the system font folders. In the worker there are
-- no such folders: TeX Live files are downloaded by name when TeX asks for
-- them. The server's xetexfontlist.txt lists the names, style and design
-- sizes of its fonts (XeTeX reads it, XeTeXFontMgr_FC.cpp); this answers
-- luaotfload's name lookups from that list, choosing the style and optical
-- size the way luaotfload does, and leaves every other lookup, and names
-- the list doesn't have, to luaotfload.
--
-- Runs once per Lua state, before any TeX code (luatexwasm.c).

local faces_by_family, face_by_name -- built on the first name lookup

-- luaotfload compares names case-folded, letters and digits only
-- (sanitize_fontname); bytes of non-ASCII names are kept.
local function sanitize(s)
  if s == nil then return nil end
  return (s:lower():gsub("[%z\1-\47\58-\64\91-\96\123-\127]", ""))
end

-- xetexfontlist.txt: one record per face, a value per line, lists preceded
-- by their length (XeTeXFontMgr_FC::searchForHostPlatformFonts).
local function read_font_list()
  local path = kpse.find_file("xetexfontlist.txt", "tex")
  local f = path and io.open(path, "rb")
  if not f then return {} end
  local lines, pos = {}, 1
  for line in f:read("a"):gmatch("([^\n]*)\n") do lines[#lines + 1] = line end
  f:close()
  local function line() pos = pos + 1; return lines[pos - 1] end
  local function number() return tonumber(line()) or 0 end
  local function list()
    local t = {}
    for i = 1, number() do t[i] = line() end
    return t
  end
  local faces = {}
  while pos <= #lines and tonumber(lines[pos]) do
    line() -- id
    local face = { path = line(), index = number() }
    face.families, face.styles, face.fullnames = list(), list(), list()
    face.psname, face.subfamily = line(), line()
    face.weight, face.width, face.slant = number(), number(), number()
    face.isregular, face.isbold, face.isitalic = number() ~= 0, number() ~= 0, number() ~= 0
    face.design, face.low, face.high = number(), number(), number()
    line(); line() -- size feature subfamily id and name code
    faces[#faces + 1] = face
  end
  return faces
end

local function build_index()
  faces_by_family, face_by_name = {}, {}
  for _, face in ipairs(read_font_list()) do
    for _, family in ipairs(face.families) do
      local key = sanitize(family)
      local list = faces_by_family[key] or {}
      faces_by_family[key] = list
      list[#list + 1] = face
    end
    for _, name in ipairs(face.fullnames) do
      face_by_name[sanitize(name)] = face_by_name[sanitize(name)] or face
    end
    face_by_name[sanitize(face.psname)] = face_by_name[sanitize(face.psname)] or face
  end
end

-- luaotfload's style codes: r, b, i, bi.
local function style_of(face)
  local bold = face.isbold or face.weight >= 600
  local italic = face.isitalic or face.slant ~= 0
  if bold and italic then return "bi" end
  if bold then return "b" end
  if italic then return "i" end
  return "r"
end

-- Among faces of one style, prefer normal width and the style's usual weight.
local function weight_penalty(face, style)
  local want = (style == "b" or style == "bi") and 700 or 400
  local penalty = math.abs((face.weight ~= 0 and face.weight or want) - want)
  if face.width ~= 0 then penalty = penalty + 100 * math.abs(face.width - 5) end
  if style == "r" and face.isregular then penalty = penalty - 1 end
  return penalty
end

-- As luaotfload's choose_size: the face whose design size is asked for,
-- else one whose range holds the size (closest design size), else the
-- closest range.
local function size_distance(face, asked)
  if face.low == 0 and face.high == 0 then return math.huge, false end
  local design, low, high = face.design * 65536, face.low * 65536, face.high * 65536
  if asked == design then return 0, true end
  if asked > low and asked <= high then return math.abs(design - asked), true end
  return asked <= low and low - asked or asked - high, false
end

local function choose(candidates, style, asked)
  local best, best_penalty, best_inrange, best_distance
  for _, face in ipairs(candidates) do
    local penalty = weight_penalty(face, style)
    local distance, inrange = size_distance(face, asked)
    local better
    if best == nil or penalty < best_penalty then
      better = true
    elseif penalty == best_penalty then
      if inrange ~= best_inrange then better = inrange
      else better = distance < best_distance end
    end
    if better then
      best, best_penalty, best_inrange, best_distance = face, penalty, inrange, distance
    end
  end
  return best
end

local function find_face(specification)
  if faces_by_family == nil then build_index() end
  local name = sanitize(specification.name)
  if not name or name == "" then return nil end
  local style = sanitize(specification.style) or "r"
  local asked = specification.optsize and tonumber(specification.optsize) * 65536
                or specification.size
  if not asked or asked <= 0 then asked = 655360 end
  local family = faces_by_family[name]
  if family then
    local matching = {}
    for _, face in ipairs(family) do
      if style_of(face) == style then matching[#matching + 1] = face end
    end
    if #matching == 0 then -- as luaotfload, the regular style
      for _, face in ipairs(family) do
        if style_of(face) == "r" then matching[#matching + 1] = face end
      end
    end
    if #matching > 0 then return choose(matching, style, asked) end
  end
  return face_by_name[name]
end

local function lookup(specification)
  local face = find_face(specification)
  if not face then return nil end
  local ttc = face.path:lower():match("%.ttc$")
  local kind = (ttc or face.path:lower():match("%.ttf$")) and "truetype fonts" or "opentype fonts"
  local path = kpse.find_file(face.path, kind)
  if not path then return nil end
  -- luaotfload numbers the fonts of a collection from 1
  return path, ttc and face.index + 1 or false
end

-- File lookups ("lmroman10-regular", "texgyretermes-regular.otf"): TeX
-- Live fonts are found by kpathsea, which downloads them. luaotfload asks
-- its name database first, which in the worker means building an empty one,
-- not finding the file, and building it again ("reload") on every pass.
local font_kinds = {
  otf = "opentype fonts", ttf = "truetype fonts", ttc = "truetype fonts",
}

local function find_font_file(filename)
  local suffix = filename:match("%.([^./]+)$")
  local kind = suffix and font_kinds[suffix:lower()]
  if kind then return kpse.find_file(filename, kind) end
  if suffix then return nil end
  return kpse.find_file(filename, "opentype fonts")
      or kpse.find_file(filename, "truetype fonts")
end

local function install()
  local names = fonts and fonts.names
  if not names or not names.lookup_font_name then return end
  local plain_file = names.lookup_font_file
  if plain_file then
    names.lookup_font_file = function(filename)
      local path = find_font_file(filename)
      if path then return path, nil, true end
      return plain_file(filename)
    end
  end
  local plain, cached = names.lookup_font_name, names.lookup_font_name_cached
  names.lookup_font_name = function(specification)
    local path, sub = lookup(specification)
    if path then return path, sub end
    return plain(specification)
  end
  names.lookup_font_name_cached = function(specification)
    local path, sub = lookup(specification)
    if path then return path, sub end
    return cached(specification)
  end
end

-- luaotfload.sty runs require('luaotfload') and then luaotfload.main(),
-- which sets up fonts.names; install the lookup right after that.
local real_require, hooked = require, false
function require(name)
  local result = table.pack(real_require(name))
  if name == "luaotfload" and not hooked and type(luaotfload) == "table"
      and type(luaotfload.main) == "function" then
    hooked = true
    local main = luaotfload.main
    luaotfload.main = function(...)
      local r = table.pack(main(...))
      install()
      return table.unpack(r, 1, r.n)
    end
  end
  return table.unpack(result, 1, result.n)
end
