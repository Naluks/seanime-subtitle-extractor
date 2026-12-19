/// <reference path="./plugin.d.ts" />
/// <reference path="./system.d.ts" />
/// <reference path="./app.d.ts" />
/// <reference path="./core.d.ts" />

// Subtitle Extractor for Seanime
// Adds a "Subtitle Extractor" tab to the player Preferences. It lists the subtitle tracks of the episode you are
// watching; you pick one and it is saved to a folder with ffmpeg, in its original format. See the README.

function init() {
    $ui.register((ctx) => {
        const BRIDGE = "[data-sub-bridge]"
        const TIMEOUT = { timeout: true }
        const clean = (v) => (v === undefined || v === null ? "" : String(v))

        function within(promise, ms) {
            return new Promise((resolve) => {
                let done = false
                ctx.setTimeout(() => { if (!done) { done = true; resolve(TIMEOUT) } }, ms)
                Promise.resolve(promise).then((v) => { if (!done) { done = true; resolve(v) } }, () => { if (!done) { done = true; resolve(null) } })
            })
        }

        // ------------------------------------------------------------ settings
        const readStore = (k, f) => { try { const v = $storage.get(k); return v === undefined || v === null ? f : v } catch (e) { return f } }
        const writeStore = (k, v) => { try { $storage.set(k, v) } catch (e) {} }
        const settings = { folder: clean(readStore("folder", "")), streams: readStore("streams", false) === true, tsDir: clean(readStore("tsdir", "")) }

        // ------------------------------------------------------------ the episode that is playing
        let ep = null // { title, number, tracks, input, isUrl }
        let status = { state: "idle", msg: "" } // idle | working | done | error
        let lastJson = ""
        let busy = false
        let pageOrigin = ""
        let running = null // the ffmpeg command that is running
        let cancelled = false

        const CODEC = {
            "S_TEXT/ASS": { name: "ASS", ext: "ass" },
            "S_TEXT/SSA": { name: "SSA", ext: "ass" },
            "S_ASS": { name: "ASS", ext: "ass" },
            "S_SSA": { name: "SSA", ext: "ass" },
            "S_TEXT/UTF8": { name: "SRT", ext: "srt" },
            "S_TEXT/WEBVTT": { name: "WebVTT", ext: "vtt" },
            "S_HDMV/PGS": { name: "PGS (image)", ext: "sup" },
            "S_VOBSUB": { name: "VobSub (image)", ext: "mks" },
        }
        const codecOf = (id) => CODEC[clean(id)] || { name: clean(id).replace(/^S_/, "") || "Unknown", ext: "mks" }

        // one folder name per language, whatever the file calls it (en, eng, en-US are all English)
        const LANGS = {
            en: "English", eng: "English", ja: "Japanese", jpn: "Japanese", pt: "Portuguese", por: "Portuguese", es: "Spanish", spa: "Spanish",
            ar: "Arabic", ara: "Arabic", fr: "French", fre: "French", fra: "French", de: "German", ger: "German", deu: "German",
            it: "Italian", ita: "Italian", ru: "Russian", rus: "Russian", zh: "Chinese", chi: "Chinese", zho: "Chinese", ko: "Korean", kor: "Korean",
            id: "Indonesian", ind: "Indonesian", ms: "Malay", may: "Malay", msa: "Malay", th: "Thai", tha: "Thai", vi: "Vietnamese", vie: "Vietnamese",
            tr: "Turkish", tur: "Turkish", pl: "Polish", pol: "Polish", nl: "Dutch", dut: "Dutch", nld: "Dutch", hi: "Hindi", hin: "Hindi",
            he: "Hebrew", heb: "Hebrew", uk: "Ukrainian", ukr: "Ukrainian", sv: "Swedish", swe: "Swedish", cs: "Czech", cze: "Czech", ces: "Czech",
            hu: "Hungarian", hun: "Hungarian", ro: "Romanian", rum: "Romanian", ron: "Romanian", el: "Greek", gre: "Greek", ell: "Greek",
            fi: "Finnish", fin: "Finnish", da: "Danish", dan: "Danish", no: "Norwegian", nor: "Norwegian", nb: "Norwegian", bg: "Bulgarian", bul: "Bulgarian",
            hr: "Croatian", hrv: "Croatian", und: "Unknown",
        }
        const REGIONS = { br: "Brazil", pt: "Portugal", "419": "Latin America", la: "Latin America", es: "Spain", cn: "Simplified", hans: "Simplified", tw: "Traditional", hk: "Traditional", hant: "Traditional" }
        function langFolder(t) {
            const raw = clean(t.languageIETF || t.language).trim()
            if (!raw) return "Unknown language"
            const parts = raw.toLowerCase().split(/[-_]/)
            const base = LANGS[parts[0]]
            if (!base) return raw
            const region = parts[1] ? REGIONS[parts[1]] : ""
            return region ? base + " (" + region + ")" : base
        }
        // an existing folder with the same name (any capitals) is reused, so every episode lands in the same place
        function sameDir(parent, name) {
            try {
                const list = $os.readDir(parent)
                for (let i = 0; i < list.length; i++) {
                    if (list[i].isDir() && list[i].name().toLowerCase() === name.toLowerCase()) return list[i].name()
                }
            }
            catch (e) {}
            return name
        }

        // Torrent streaming keeps the video as <download folder>/<torrent id>/<path in the torrent>. Reading that file
        // from the disk does not touch Seanime's player stream, which is what made Seanime freeze.
        function defaultTsDir() {
            try { return $filepath.join($os.tempDir(), "seanime", "torrentstream") } catch (e) { return "" }
        }
        function findStreamFile() {
            const dir = clean(settings.tsDir).trim() || defaultTsDir()
            if (!dir || !ep || !ep.streamPath) return ""
            const rel = ep.streamPath.split(/[\\/]+/).filter((x) => x)
            let best = ""
            let bestTime = 0
            try {
                const list = $os.readDir(dir)
                for (let i = 0; i < list.length; i++) {
                    if (!list[i].isDir()) continue
                    const p = $filepath.join.apply(null, [dir, list[i].name()].concat(rel))
                    try {
                        const st = $os.stat(p)
                        const mt = st.modTime()
                        const t = typeof mt.unix === "function" ? mt.unix() : typeof mt.getTime === "function" ? mt.getTime() : 0
                        if (st.size() > 0 && t >= bestTime) { best = p; bestTime = t }
                    }
                    catch (e) {}
                }
            }
            catch (e) {}
            return best
        }

        function trackList() {
            if (!ep) return []
            return ep.tracks.map((t, i) => {
                const c = codecOf(t.codecID)
                return {
                    i: i,
                    name: clean(t.name),
                    lang: clean(t.languageIETF || t.language),
                    codec: c.name,
                    ext: c.ext,
                    def: !!t.default,
                    forced: !!t.forced,
                }
            })
        }

        function snapshot() {
            return JSON.stringify({
                folder: settings.folder,
                title: ep ? ep.title : "",
                number: ep ? ep.number : 0,
                canExtract: !!(ep && ep.input),
                tsDir: settings.tsDir,
                tsDefault: defaultTsDir(),
                isStream: !!(ep && ep.isUrl),
                streams: settings.streams,
                tracks: trackList(),
                status: status,
            })
        }

        async function push() {
            try {
                const json = snapshot()
                if (json === lastJson) return
                const el = await within(ctx.dom.queryOne(BRIDGE), 3000)
                if (!el || el === TIMEOUT) return
                el.setAttribute("data-sub", json)
                lastJson = json
            }
            catch (e) {}
        }

        ctx.videoCore.addEventListener("video-loaded", (event) => {
            const info = event && event.state && event.state.playbackInfo
            if (!info) return
            const meta = info.mkvMetadata
            const tracks = (meta && meta.subtitleTracks) || []
            const media = info.media
            const t = (media && media.title) || {}
            const num = info.episode ? Number(info.episode.progressNumber || info.episode.episodeNumber) || 0 : 0
            let input = ""
            let isUrl = false
            if (info.localFile && info.localFile.path) input = clean(info.localFile.path)
            else if (clean(info.streamUrl)) { input = clean(info.streamUrl); isUrl = true } // Seanime's own stream, "{{SERVER_URL}}/api/..." until the page fills the address in
            ep = {
                title: clean(t.english || t.romaji || t.userPreferred || (info.localFile && info.localFile.parsedInfo && info.localFile.parsedInfo.title) || "Episode"),
                number: num,
                duration: Number(meta && meta.duration) || 0,
                streamPath: clean(info.streamPath),
                tracks: tracks,
                input: input,
                isUrl: isUrl,
            }
            status = { state: "idle", msg: "" }
            lastJson = ""
            push()
            ctx.setTimeout(() => push(), 2500)
        })
        ctx.setInterval(() => push(), 2000)

        // ------------------------------------------------------------ extracting
        const safe = (s) => clean(s).replace(/[<>:"\/\\|?*\x00-\x1f]+/g, " ").replace(/\s+/g, " ").trim().replace(/[. ]+$/, "").slice(0, 80)

        function fail(msg) { status = { state: "error", msg: msg }; busy = false; push(); try { ctx.videoCore.showMessage("Subtitle extractor: " + msg.slice(0, 120), 6000) } catch (e) {} }

        function extract(index) {
            if (busy) return
            if (!ep || !ep.input) return fail("This video can't be read as a file (only local files and Seanime's own streams work).")
            const t = ep.tracks[index]
            if (!t) return fail("That subtitle track is no longer available.")
            const folder = clean(settings.folder).trim()
            if (!folder) return fail("Choose a folder first.")
            const c = codecOf(t.codecID)
            const tag = safe([clean(t.languageIETF || t.language), clean(t.name)].filter((x) => x).join(" ")) || ("track " + (index + 1))
            const base = safe(ep.title) + (ep.number ? " - " + (ep.number < 10 ? "0" : "") + ep.number : "")
            // <folder>/<anime name>/<language>/
            const animeDir = sameDir(folder, safe(ep.title) || "Anime")
            const animePath = $filepath.join(folder, animeDir)
            const dir = $filepath.join(animePath, sameDir(animePath, safe(langFolder(t)) || "Unknown language"))
            try { $os.mkdirAll(dir, 493) }
            catch (e) { return fail("Can't create that folder. The plugin may only write inside your Home, Downloads, Desktop and Documents folders.") }
            const out = $filepath.join(dir, base + " - " + tag + "." + c.ext)
            let src = ep.input
            let fromDisk = false
            if (ep.isUrl) {
                const f = findStreamFile()
                if (f) { src = f; fromDisk = true }
            }
            if (ep.isUrl && !fromDisk && !settings.streams) return fail("Couldn't find the downloaded video in " + (clean(settings.tsDir).trim() || defaultTsDir()) + (ep.streamPath ? " (looking for " + ep.streamPath + ")" : "") + ". Set the torrent stream folder in this tab to the one in Seanime's torrent streaming settings.")
            if (ep.isUrl && !fromDisk) {
                const origin = /^https?:\/\/[^/]+$/.test(pageOrigin) ? pageOrigin : "http://127.0.0.1:43211"
                src = src.replace("{{SERVER_URL}}", origin)
                if (src.charAt(0) === "/") src = origin + src
                if (!/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?\//.test(src)) return fail("Seanime is not running on this computer's own address, so its stream can't be read.")
            }
            busy = true
            status = { state: "working", msg: "Extracting " + tag + "...", pct: -1 }
            push()
            let errText = ""
            cancelled = false
            try {
                const cmd = $osExtra.asyncCmd("ffmpeg", "-y", "-v", "error", "-nostats", "-progress", "pipe:1", "-i", src, "-map", "0:s:" + index, "-c", "copy", out)
                running = cmd
                let outText = ""
                cmd.run((data, err, code) => {
                    if (data && data.length) {
                        outText = (outText + String.fromCharCode.apply(null, Array.prototype.slice.call(data))).slice(-600)
                        const m = outText.match(/out_time_(?:us|ms)=(\d+)/g)
                        if (m && ep && ep.duration > 0) {
                            const last = Number(m[m.length - 1].replace(/\D+=?/, "").replace(/^.*=/, ""))
                            const pct = Math.max(0, Math.min(99, Math.floor((last / 1000000) / ep.duration * 100)))
                            if (status.state === "working" && status.pct !== pct) { status = { state: "working", msg: status.msg, pct: pct }; push() }
                        }
                    }
                    if (err) errText += String.fromCharCode.apply(null, Array.prototype.slice.call(err)) + "\n"
                    if (code === undefined || code === null) return
                    running = null
                    if (cancelled) { busy = false; status = { state: "idle", msg: "Cancelled." }; push(); return }
                    if (code === 0) {
                        busy = false
                        status = { state: "done", msg: "Saved: " + out, pct: 100 }
                        push()
                        try { ctx.videoCore.showMessage("Subtitle saved: " + out, 5000) } catch (e) {}
                    }
                    else fail("ffmpeg failed" + (errText.trim() ? ": " + errText.trim().slice(0, 240) : " (code " + code + ")"))
                })
            }
            catch (e) {
                const m = clean(e && e.message ? e.message : e)
                if (/not authorized|permission|allowed/i.test(m)) fail("Seanime blocked this: the video or the folder is outside the places the plugin may use (Home, Downloads, Desktop, Documents and your anime library).")
                else fail("Could not start ffmpeg. Is it installed and on your PATH? (" + m.slice(0, 140) + ")")
            }
        }

        // ------------------------------------------------------------ page bridge
        async function handle(el) {
            const act = clean(await el.getAttribute("data-act"))
            let payload = {}
            try { payload = JSON.parse(clean(await el.getAttribute("data-payload")) || "{}") } catch (e) {}
            if (payload.origin) pageOrigin = clean(payload.origin)
            if (act === "folder") {
                settings.folder = clean(payload.folder).trim()
                writeStore("folder", settings.folder)
                if (status.state !== "working") status = { state: "idle", msg: "" }
                push()
            }
            else if (act === "tsdir") { settings.tsDir = clean(payload.dir).trim(); writeStore("tsdir", settings.tsDir); lastJson = ""; push() }
            else if (act === "streams") { settings.streams = !!payload.on; writeStore("streams", settings.streams); lastJson = ""; push() }
            else if (act === "cancel") {
                cancelled = true
                try { running && running.getCommand().process.kill() } catch (e) {}
                if (!running) { busy = false; status = { state: "idle", msg: "" } }
                push()
            }
            else if (act === "extract") extract(Number(payload.index))
            else if (act === "hello") { lastJson = ""; push() }
        }

        // This function runs inside the page (not in the plugin): it is sent to the page as text
        function subClient() {
            var VERSION = "1.0.1"
            if (window.__subClient === VERSION) return
            if (typeof window.__subDispose === "function") { try { window.__subDispose() } catch (e) {} }
            window.__subClient = VERSION
            var D = null
            var seq = 0
            function send(act, payload) {
                var b = document.querySelector("[data-sub-bridge]")
                if (!b) return
                b.setAttribute("data-act", act)
                b.setAttribute("data-payload", JSON.stringify(payload || {}))
                b.setAttribute("data-seq", String(++seq))
                b.click()
            }
            function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" }[c] }) }
            function read() {
                try {
                    var b = document.querySelector("[data-sub-bridge]")
                    var raw = b ? b.getAttribute("data-sub") || "" : ""
                    if (raw === (read.last || "")) return false
                    read.last = raw
                    D = raw ? JSON.parse(raw) : null
                    return true
                } catch (e) { return false }
            }
            function draw(p, force) {
                var changed = read()
                if (!changed && !force) return
                var folderEl = p.querySelector("[data-sub-folder]")
                var keep = folderEl && document.activeElement === folderEl ? folderEl.value : null
                var h = "<div style=\"font-weight:600;color:#e4e4e7\">Subtitle Extractor</div>"
                if (!D || !D.title) {
                    h += "<div style=\"color:#a1a1aa;font-size:.85rem\">Play an episode, then open this tab to see its subtitles.</div>"
                } else {
                    h += "<div style=\"color:#a1a1aa;font-size:.85rem\">" + esc(D.title) + (D.number ? " - episode " + D.number : "") + "</div>"
                }
                h += "<div style=\"display:flex;flex-direction:column;gap:.4rem\"><div style=\"font-size:.8rem;color:#a1a1aa\">Save to this folder (Home, Downloads, Desktop or Documents)</div>"
                h += "<input data-sub-folder type=\"text\" placeholder=\"C:\\\\Users\\\\you\\\\Downloads\\\\Subtitles\" value=\"" + esc(keep !== null ? keep : D ? D.folder : "") + "\" style=\"background:#000;color:#fff;border:1px solid rgba(255,255,255,.2);border-radius:.5rem;padding:.45rem .6rem;font:inherit;width:100%\"></div>"
                if (D && D.title && D.isStream) {
                    h += "<div style=\"display:flex;flex-direction:column;gap:.4rem\"><div style=\"font-size:.8rem;color:#a1a1aa\">Torrent stream download folder (where Seanime keeps streamed videos; empty = the default)</div><input data-sub-tsdir type=\"text\" placeholder=\"" + esc(D.tsDefault) + "\" value=\"" + esc(D.tsDir) + "\" style=\"background:#000;color:#fff;border:1px solid rgba(255,255,255,.2);border-radius:.5rem;padding:.45rem .6rem;font:inherit;width:100%\"></div>"
                    h += "<label style=\"display:flex;gap:.6rem;align-items:flex-start;padding:.6rem .9rem;border:1px solid rgba(245,158,11,.4);border-radius:.7rem;background:rgba(245,158,11,.06);cursor:pointer\"><input type=\"checkbox\" data-sub-streams" + (D.streams ? " checked" : "") + " style=\"margin-top:.2rem\"><span><span style=\"font-weight:600;color:#e4e4e7\">If the file isn't found, read it through Seanime instead</span><br><span style=\"font-size:.78rem;color:#a1a1aa\">Risky: ffmpeg then reads the whole video through Seanime's player stream, which can make Seanime very slow or freeze. Leave it off if the folder above is right.</span></span></label>"
                }
                if (D && D.status && D.status.state === "working") {
                    var pc = D.status.pct
                    h += "<style>@keyframes subSlide{0%{margin-left:-35%}100%{margin-left:100%}}</style><div style=\"display:flex;align-items:center;gap:.7rem\"><div style=\"flex:1;height:.55rem;border-radius:1rem;background:rgba(255,255,255,.1);overflow:hidden\">"
                        + (pc >= 0 ? "<div style=\"height:100%;width:" + pc + "%;background:#6152df;border-radius:1rem;transition:width .3s\"></div>" : "<div style=\"height:100%;width:35%;background:#6152df;border-radius:1rem;animation:subSlide 1.1s linear infinite\"></div>")
                        + "</div><div style=\"font-size:.8rem;color:#a1a1aa;min-width:2.5rem;text-align:right\">" + (pc >= 0 ? pc + "%" : "...") + "</div></div>"
                }
                if (D && D.status && D.status.state === "working") h += "<button type=\"button\" data-sub-cancel style=\"padding:.45rem 1rem;border-radius:.6rem;border:1px solid rgba(248,113,113,.5);background:rgba(248,113,113,.12);color:#fca5a5;font-weight:600;cursor:pointer;width:fit-content\">Cancel</button>"
                if (D && D.title) {
                    if (!D.tracks.length) h += "<div style=\"color:#f59e0b;font-size:.85rem\">This video has no subtitle tracks inside it.</div>"
                    D.tracks.forEach(function (t) {
                        var label = (t.lang ? t.lang.toUpperCase() + " - " : "") + (t.name || "Track " + (t.i + 1))
                        h += "<div style=\"display:flex;align-items:center;justify-content:space-between;gap:1rem;padding:.6rem .9rem;border:1px solid rgba(255,255,255,.1);border-radius:.7rem;background:rgba(255,255,255,.03)\">"
                            + "<div><div style=\"font-weight:600;color:#e4e4e7\">" + esc(label) + "</div><div style=\"font-size:.78rem;color:#a1a1aa\">" + esc(t.codec) + (t.def ? " - default" : "") + (t.forced ? " - forced" : "") + " - saved as ." + esc(t.ext) + "</div></div>"
                            + "<button type=\"button\" data-sub-go=\"" + t.i + "\" style=\"padding:.45rem 1rem;border-radius:.6rem;border:1px solid rgba(255,255,255,.25);background:#6152df;color:#fff;font-weight:600;cursor:pointer" + (D.canExtract && D.status.state !== "working" ? "" : ";opacity:.4;pointer-events:none") + "\">Extract</button></div>"
                    })
                    if (!D.canExtract && !D.isStream) h += "<div style=\"color:#f59e0b;font-size:.85rem\">This video isn't a local file or a Seanime stream, so it can't be extracted.</div>"
                }
                if (D && D.status && D.status.msg) h += "<div style=\"font-size:.85rem;color:" + (D.status.state === "error" ? "#f87171" : D.status.state === "done" ? "#4ade80" : "#a1a1aa") + ";word-break:break-all\">" + esc(D.status.msg) + "</div>"
                h += "<div style=\"font-size:.78rem;color:#a1a1aa\">Needs ffmpeg installed. The subtitles are copied as they are inside the video (ASS stays ASS, SRT stays SRT). Fonts are not extracted.</div>"
                p.innerHTML = h
                var f = p.querySelector("[data-sub-folder]")
                if (f) {
                    f.addEventListener("change", function () { send("folder", { folder: f.value }) })
                    if (keep !== null) f.focus()
                }
                var td = p.querySelector("[data-sub-tsdir]")
                if (td) td.addEventListener("change", function () { send("tsdir", { dir: td.value }) })
                var cs = p.querySelector("[data-sub-streams]")
                if (cs) cs.addEventListener("change", function () { send("streams", { on: cs.checked }) })
                var cc = p.querySelector("[data-sub-cancel]")
                if (cc) cc.addEventListener("click", function () { send("cancel", {}) })
                Array.prototype.forEach.call(p.querySelectorAll("[data-sub-go]"), function (btn) {
                    btn.addEventListener("click", function () {
                        var inp = p.querySelector("[data-sub-folder]")
                        if (inp) send("folder", { folder: inp.value })
                        send("extract", { index: Number(btn.getAttribute("data-sub-go")), origin: location.origin })
                    })
                })
            }
            function panel() {
                var p = document.createElement("div")
                p.setAttribute("data-sub-panel", "")
                p.style.cssText = "display:flex;flex-direction:column;gap:.7rem;margin-top:1rem;max-width:42rem"
                draw(p, true)
                return p
            }
            function tabs() {
                try {
                    var list = document.querySelector("[role=dialog] [role=tablist]")
                    if (!list || list.textContent.indexOf("Keyboard Shortcuts") < 0 || list.querySelector("[data-sub-tab]")) return
                    var all = list.querySelectorAll("[role=tab]")
                    var last = null
                    Array.prototype.forEach.call(all, function (t) {
                        if (last) return
                        var own = false
                        Array.prototype.forEach.call(t.attributes, function (a) { if (/^data-.*-tab$/.test(a.name)) own = true })
                        if (!own) last = t
                    })
                    if (!last) return
                    var tab = last.cloneNode(true)
                    Array.prototype.slice.call(tab.attributes).forEach(function (a) { if (/^data-.*-tab$/.test(a.name)) tab.removeAttribute(a.name) })
                    tab.setAttribute("data-sub-tab", "")
                    tab.removeAttribute("id"); tab.removeAttribute("aria-controls")
                    tab.setAttribute("data-state", "inactive"); tab.setAttribute("aria-selected", "false")
                    tab.textContent = "Subtitle Extractor"
                    list.appendChild(tab)
                    var hidden = null
                    function close() {
                        var pn = document.querySelector("[data-sub-panel]")
                        if (pn) pn.remove()
                        if (hidden) { hidden.style.display = ""; hidden = null }
                        tab.setAttribute("data-state", "inactive"); tab.setAttribute("aria-selected", "false")
                    }
                    list.addEventListener("mousedown", function (e) { if (!e.target.closest("[data-sub-tab]")) close() }, true)
                    tab.addEventListener("click", function (e) {
                        e.preventDefault(); e.stopPropagation()
                        if (document.querySelector("[data-sub-panel]")) return
                        Array.prototype.forEach.call(list.querySelectorAll("[role=tab]"), function (t) { if (t !== tab) { t.setAttribute("data-state", "inactive"); t.setAttribute("aria-selected", "false") } })
                        tab.setAttribute("data-state", "active"); tab.setAttribute("aria-selected", "true")
                        var cur = list.parentElement.querySelector("[role=tabpanel]:not([hidden])")
                        if (cur) { cur.style.display = "none"; hidden = cur }
                        read.last = ""
                        send("hello", { origin: location.origin })
                        list.insertAdjacentElement("afterend", panel())
                    })
                } catch (e) {}
            }
            var tabTimer = setInterval(tabs, 600)
            var drawTimer = setInterval(function () { var p = document.querySelector("[data-sub-panel]"); if (p) draw(p, false) }, 500)
            window.__subDispose = function () {
                clearInterval(tabTimer)
                clearInterval(drawTimer)
                Array.prototype.forEach.call(document.querySelectorAll("[data-sub-tab],[data-sub-panel]"), function (e) { e.remove() })
                window.__subClient = null
            }
        }

        let setupRunning = false
        let setupStarted = 0
        async function setup() {
            if (setupRunning && Date.now() - setupStarted > 10000) setupRunning = false
            if (setupRunning) return
            setupRunning = true
            setupStarted = Date.now()
            try {
                const have = await within(ctx.dom.queryOne(BRIDGE), 4000)
                if (have) return
                const bridge = await ctx.dom.createElement("div")
                bridge.setAttribute("data-sub-bridge", "")
                bridge.setCssText("display:none")
                ctx.dom.asElement(bridge.id).addEventListener("click", async () => {
                    try {
                        const el = await ctx.dom.queryOne(BRIDGE)
                        if (el) await handle(el)
                    }
                    catch (e) { console.warn("subtitle-extractor: could not handle a request", e) }
                })
                const script = await ctx.dom.createElement("script")
                script.setProperty("text", "(" + String(subClient) + ")()")
                lastJson = ""
            }
            catch (e) { console.warn("subtitle-extractor: setup failed", e) }
            finally { setupRunning = false }
        }

        ctx.dom.onReady(() => { setup() })
        ctx.setInterval(async () => {
            try {
                const b = await within(ctx.dom.queryOne(BRIDGE), 3000)
                if (b !== TIMEOUT && !b) await setup()
            }
            catch (e) {}
        }, 6000)
    })
}
