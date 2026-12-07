/*!
 * H7-ATP (H7 Anti-Tamper Protocol) v2.0.0
 * CSP-safe anti-tamper core
 */
(function (root, factory) {
  if (typeof exports === "object" && typeof module !== "undefined") {
    module.exports = factory();
  } else if (typeof define === "function" && define.amd) {
    define(factory);
  } else {
    var globalScope = typeof globalThis !== "undefined" ? globalThis : root || self;
    globalScope.H7ATP = factory();
    globalScope.H7AntiTamperProtocol = globalScope.H7ATP;
  }
})(this, function () {
  "use strict";

  // ============================================================================
  // 1. Constants, Native Snapshots & Runtime State
  // ============================================================================

  var VERSION = "2.0.0";
  var DEFAULT_PASSPHRASE_HASH = "12d728c20cd619119f0f3ade08e7b349";
  var MAX_KEY_BUFFER = 64;

  // Snapshot native references at boot before any console tampering
  var fnToString = Function.prototype.toString;
  var nativeSetInterval = window.setInterval;
  var nativePerfNow = typeof performance !== "undefined" && performance.now ? performance.now : null;

  var SCRIPT_SITE_BASE = (function () {
    try {
      if (typeof document !== "undefined" && document.currentScript && document.currentScript.src) {
        var u = new URL(document.currentScript.src, window.location.href);
        var dir = u.pathname.replace(/\/(?:assets\/)?js\/[^/]*$/, "/").replace(/\/[^/]*$/, "/");
        return u.origin + dir;
      }
    } catch (e) {}
    return "";
  })();

  var _unlocked = false;
  var _active = false;
  var isTamperActive = false;
  var probeStateMap = {};
  var registeredProbes = [];
  var scanTimerId = 0;
  var mobileStopTimerId = 0;
  var scanCycleCount = 0;
  var keystrokeBuffer = "";
  var tapTimestamps = [];
  var lockdownRendered = false;
  var cachedWhitelistHref = "";
  var cachedWhitelistResult = false;

  var runtimeEnv = {
    isIframe: false, isDesktop: false, isMobile: false, isRealMobile: false,
    isQQBrowser: false, isFirefox: false, isMacOS: false, isEdge: false,
    isLegacyEdge: false, isIE: false, isIOSChrome: false, isIOSEdge: false,
    isChromium: false, isCrawler: false
  };

  var ProbeType = {
    Unknown: -1,
    RegexInspect: 0,
    ElementGetter: 1,
    ViewportAnomaly: 2,
    TemporalInspect: 3,
    CallableInspect: 4,
    BreakpointTrap: 5,
    RenderTiming: 6,
    MobileConsole: 7,
    NativePatch: 8,
    ErrorStack: 9,
    Automation: 10,
    DOMWatermark: 11
  };

  var protocolConfig = {
    passphraseHash: DEFAULT_PASSPHRASE_HASH,
    keyParam: "h7key",
    sessionStorageKey: "__h7_atp_clearance__",
    enableKeystrokeUnlock: true,
    enableTapUnlock: true,
    onTamperDetected: executeDefaultLockdown,
    onTamperCleared: null,
    redirectUrl: "seized.html",
    fallbackUrl: "",
    lockdownHTML: "",
    scanInterval: 500,
    lockContextMenu: true,
    lockSelect: false,
    lockCopy: false,
    lockCut: false,
    lockPaste: false,
    haltOnMobileTimeout: 0,
    haltOnTamper: false,
    probes: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
    scrubConsole: true,
    whitelist: null,
    lockIframeAncestors: true,
    allowCrawlers: true
  };

  var flexibleOptionKeys = ["probes", "onTamperCleared", "whitelist"];

  // ============================================================================
  // 2. Console & Easter Egg Helpers
  // ============================================================================

  var nativeConsole = window.console || {
    log: function () {}, table: function () {}, clear: function () {}, warn: function () {}
  };
  var emitLog = nativeConsole.log;
  var emitTable = nativeConsole.table;
  var emitClear = nativeConsole.clear;

  function dropEasterEgg(title, body) {
    try {
      emitLog.call(
        nativeConsole,
        "%c <!-?> " + title + " %c\n" + body,
        "background:#050505;color:#25ff00;font-weight:bold;padding:4px 8px;border:1px solid #25ff00;font-family:monospace;",
        "color:#a1a1aa;font-family:monospace;font-size:12px;"
      );
    } catch (e) {}
  }

  function scrubConsoleOutput() {
    if (protocolConfig.scrubConsole && !_unlocked) {
      try { emitClear.call(nativeConsole); } catch (e) {}
    }
  }

  function showMiniToast(text) {
    try {
      var el = document.createElement("div");
      el.textContent = text;
      Object.assign(el.style, {
        position: "fixed", bottom: "18px", right: "18px", zIndex: "100001",
        background: "#050505", color: "#25ff00", border: "1px dashed #25ff00",
        padding: "10px 14px", fontFamily: '"Source Code Pro", monospace',
        fontSize: "0.78rem", letterSpacing: "0.06em", transition: "opacity 0.5s ease"
      });
      document.body.appendChild(el);
      setTimeout(function () { el.style.opacity = "0"; }, 2800);
      setTimeout(function () { if (el.parentNode) el.remove(); }, 3400);
    } catch (e) {}
  }

  function installHackerHoneypots() {
    var traps = {
      bypassATP: function () {
        dropEasterEgg("YOU GOT ME! 😂", "Just kidding. Did you really think window.bypassATP() would work? Hi though! 👋 — Hethwik");
        return "NICE_TRY_SCRIPT_KIDDIE";
      },
      hackH7: function () {
        dropEasterEgg("HI! 👋", "You found a honeypot! Fun fact: the real encryption is AES-256-GCM + ML-KEM-1024, and the code is already public anyway 😂");
        return "ACCESS_DENIED_WITH_LOVE";
      },
      getAdminPass: function () {
        dropEasterEgg("ADMIN PASSWORD LEAKED?!", "Here it is: hunter2 (jk, it's Ed25519 signed offline — good luck factoring that 😂)");
        return "hunter2";
      }
    };

    Object.keys(traps).forEach(function (name) {
      try {
        if (!(name in window)) {
          Object.defineProperty(window, name, {
            configurable: false,
            enumerable: false,
            value: traps[name]
          });
        }
      } catch (e) {}
    });

    // Juicy fake property getters
    ["__MASTER_KEY__", "adminMode", "godMode"].forEach(function (prop) {
      try {
        if (!(prop in window)) {
          Object.defineProperty(window, prop, {
            configurable: false,
            enumerable: false,
            get: function () {
              dropEasterEgg("OH, SNOOPING " + prop + "?", "Hi! 👋 Nothing here except good vibes and zero plaintext keys 😂");
              return "YOU_GOT_ME_JK";
            },
            set: function () {
              dropEasterEgg("NICE TRY 😂", "Setting window." + prop + " = true doesn't unlock anything. Close DevTools and say hi properly!");
            }
          });
        }
      } catch (e) {}
    });
  }

  // Konami Code Easter Egg (↑ ↑ ↓ ↓ ← → ← → B A)
  function bindKonamiEasterEgg() {
    var seq = ["ArrowUp", "ArrowUp", "ArrowDown", "ArrowDown", "ArrowLeft", "ArrowRight", "ArrowLeft", "ArrowRight", "b", "a"];
    var pos = 0;
    window.addEventListener("keydown", function (e) {
      var k = (e.key || "").length === 1 ? e.key.toLowerCase() : e.key;
      if (k === seq[pos]) {
        pos++;
        if (pos === seq.length) {
          pos = 0;
          showMiniToast("<!-?> HI! YOU FOUND THE KONAMI EGG 😂 — HETHWIK");
          dropEasterEgg("KONAMI CODE UNLOCKED", "Still not unlocking DevTools, but respect for trying ↑↑↓↓←→←→BA 😂");
        }
      } else {
        pos = 0;
      }
    }, true);
  }

  // ============================================================================
  // 3. Utilities & Environment Detection
  // ============================================================================

  function resetProbeFlag(probeId) { probeStateMap[probeId] = false; }

  function isAnyProbeTripped() {
    for (var key in probeStateMap) {
      if (Object.prototype.hasOwnProperty.call(probeStateMap, key) && probeStateMap[key]) {
        isTamperActive = true;
        return true;
      }
    }
    isTamperActive = false;
    return false;
  }

  function getTimestamp() {
    return nativePerfNow ? nativePerfNow.call(performance) : new Date().getTime();
  }

  function measureDuration(fn) {
    var start = getTimestamp();
    fn();
    return getTimestamp() - start;
  }

  function wrapNativeDialogs(onBefore, onAfter) {
    function createWrapper(nativeFn) {
      return function () {
        if (onBefore) onBefore();
        var result = nativeFn.apply(window, arguments);
        if (onAfter) onAfter();
        return result;
      };
    }
    try {
      window.alert = createWrapper(window.alert);
      window.confirm = createWrapper(window.confirm);
      window.prompt = createWrapper(window.prompt);
    } catch (e) {}
  }

  function analyzeEnvironment() {
    var ua = (navigator.userAgent || "").toLowerCase();
    var platform = (navigator.platform || "").toLowerCase();
    var hasToken = function (t) { return ua.indexOf(t) !== -1; };

    var uaMobile = /(iphone|ipad|ipod|ios|android|mobile)/i.test(ua);
    var platformDesktop = /(win|mac|linux x86_64|x11)/i.test(platform);
    var hasCoarsePointer = typeof window.matchMedia === "function" && window.matchMedia("(pointer: coarse)").matches;
    var hasFinePointer = typeof window.matchMedia === "function" && window.matchMedia("(any-pointer: fine)").matches;

    var isRealMobile = uaMobile && !platformDesktop && hasCoarsePointer && !hasFinePointer;
    var isMobile = uaMobile || (typeof navigator.maxTouchPoints === "number" && navigator.maxTouchPoints > 1 && !platformDesktop);

    Object.assign(runtimeEnv, {
      isIframe: Boolean(window.top) && window !== window.top,
      isDesktop: !isRealMobile,
      isMobile: isMobile,
      isRealMobile: isRealMobile,
      isQQBrowser: hasToken("qqbrowser"),
      isFirefox: hasToken("firefox"),
      isMacOS: hasToken("macintosh") || /mac/i.test(platform),
      isEdge: hasToken("edg") || hasToken("edge"),
      isLegacyEdge: hasToken("edge") && !hasToken("chrome"),
      isIE: (hasToken("edge") && !hasToken("chrome")) || hasToken("trident") || hasToken("msie"),
      isIOSChrome: hasToken("crios"),
      isIOSEdge: hasToken("edgios"),
      isChromium: hasToken("chrome") || hasToken("chromium") || hasToken("brave") || hasToken("crios"),
      isCrawler: !isMobile && /(googlebot|baiduspider|bingbot|applebot|petalbot|yandexbot|bytespider|chrome-lighthouse|moto g power)/i.test(ua)
    });
  }

  function buildBenchmarkPayload() {
    var record = {};
    for (var i = 0; i < 500; i++) record[String(i)] = String(i);
    var list = [];
    for (var j = 0; j < 50; j++) list.push(record);
    return list;
  }

  function isWhitelistedLocation() {
    var rule = protocolConfig.whitelist;
    if (!rule) return false;
    if (typeof rule === "function") return Boolean(rule());
    if (!rule.length) return false;
    var currentUrl = location.href;
    if (cachedWhitelistHref === currentUrl) return cachedWhitelistResult;
    cachedWhitelistHref = currentUrl;
    var matched = false;
    for (var i = 0; i < rule.length; i++) {
      var entry = rule[i];
      if (typeof entry === "string" && currentUrl.indexOf(entry) !== -1) { matched = true; break; }
      if (entry && typeof entry.test === "function" && entry.test(currentUrl)) { matched = true; break; }
    }
    cachedWhitelistResult = matched;
    return matched;
  }

  // ============================================================================
  // 4. Built-in MD5 Hasher (Passphrase Verification)
  // ============================================================================

  var CHAR_BITS = 8;
  function add32(x, y) { var l = (x & 0xffff) + (y & 0xffff); return (((x >> 16) + (y >> 16) + (l >> 16)) << 16) | (l & 0xffff); }
  function rotLeft(n, s) { return (n << s) | (n >>> (32 - s)); }
  function roundCommon(q, a, b, x, s, t) { return add32(rotLeft(add32(add32(a, q), add32(x, t)), s), b); }
  function roundF(a, b, c, d, x, s, t) { return roundCommon((b & c) | (~b & d), a, b, x, s, t); }
  function roundG(a, b, c, d, x, s, t) { return roundCommon((b & d) | (c & ~d), a, b, x, s, t); }
  function roundH(a, b, c, d, x, s, t) { return roundCommon(b ^ c ^ d, a, b, x, s, t); }
  function roundI(a, b, c, d, x, s, t) { return roundCommon(c ^ (b | ~d), a, b, x, s, t); }
  function strToWords(str) {
    var w = [], mask = (1 << CHAR_BITS) - 1;
    for (var i = 0; i < str.length * CHAR_BITS; i += CHAR_BITS) w[i >> 5] |= (str.charCodeAt(i / CHAR_BITS) & mask) << (i % 32);
    return w;
  }
  function computeMD5Words(x, bitLen) {
    x[bitLen >> 5] |= 0x80 << (bitLen % 32);
    x[(((bitLen + 64) >>> 9) << 4) + 14] = bitLen;
    var a = 1732584193, b = -271733879, c = -1732584194, d = 271733878;
    for (var i = 0; i < x.length; i += 16) {
      var pa = a, pb = b, pc = c, pd = d;
      a = roundF(a, b, c, d, x[i+0], 7, -680876936); d = roundF(d, a, b, c, x[i+1], 12, -389564586);
      c = roundF(c, d, a, b, x[i+2], 17, 606105819); b = roundF(b, c, d, a, x[i+3], 22, -1044525330);
      a = roundF(a, b, c, d, x[i+4], 7, -176418897); d = roundF(d, a, b, c, x[i+5], 12, 1200080426);
      c = roundF(c, d, a, b, x[i+6], 17, -1473231341); b = roundF(b, c, d, a, x[i+7], 22, -45705983);
      a = roundF(a, b, c, d, x[i+8], 7, 1770035416); d = roundF(d, a, b, c, x[i+9], 12, -1958414417);
      c = roundF(c, d, a, b, x[i+10], 17, -42063); b = roundF(b, c, d, a, x[i+11], 22, -1990404162);
      a = roundF(a, b, c, d, x[i+12], 7, 1804603682); d = roundF(d, a, b, c, x[i+13], 12, -40341101);
      c = roundF(c, d, a, b, x[i+14], 17, -1502002290); b = roundF(b, c, d, a, x[i+15], 22, 1236535329);
      a = roundG(a, b, c, d, x[i+1], 5, -165796510); d = roundG(d, a, b, c, x[i+6], 9, -1069501632);
      c = roundG(c, d, a, b, x[i+11], 14, 643717713); b = roundG(b, c, d, a, x[i+0], 20, -373897302);
      a = roundG(a, b, c, d, x[i+5], 5, -701558691); d = roundG(d, a, b, c, x[i+10], 9, 38016083);
      c = roundG(c, d, a, b, x[i+15], 14, -660478335); b = roundG(b, c, d, a, x[i+4], 20, -405537848);
      a = roundG(a, b, c, d, x[i+9], 5, 568446438); d = roundG(d, a, b, c, x[i+14], 9, -1019803690);
      c = roundG(c, d, a, b, x[i+3], 14, -187363961); b = roundG(b, c, d, a, x[i+8], 20, 1163531501);
      a = roundG(a, b, c, d, x[i+13], 5, -1444681467); d = roundG(d, a, b, c, x[i+2], 9, -51403784);
      c = roundG(c, d, a, b, x[i+7], 14, 1735328473); b = roundG(b, c, d, a, x[i+12], 20, -1926607734);
      a = roundH(a, b, c, d, x[i+5], 4, -378558); d = roundH(d, a, b, c, x[i+8], 11, -2022574463);
      c = roundH(c, d, a, b, x[i+11], 16, 1839030562); b = roundH(b, c, d, a, x[i+14], 23, -35309556);
      a = roundH(a, b, c, d, x[i+1], 4, -1530992060); d = roundH(d, a, b, c, x[i+4], 11, 1272893353);
      c = roundH(c, d, a, b, x[i+7], 16, -155497632); b = roundH(b, c, d, a, x[i+10], 23, -1094730640);
      a = roundH(a, b, c, d, x[i+13], 4, 681279174); d = roundH(d, a, b, c, x[i+0], 11, -358537222);
      c = roundH(c, d, a, b, x[i+3], 16, -722521979); b = roundH(b, c, d, a, x[i+6], 23, 76029189);
      a = roundH(a, b, c, d, x[i+9], 4, -640364487); d = roundH(d, a, b, c, x[i+12], 11, -421815835);
      c = roundH(c, d, a, b, x[i+15], 16, 530742520); b = roundH(b, c, d, a, x[i+2], 23, -995338651);
      a = roundI(a, b, c, d, x[i+0], 6, -198630844); d = roundI(d, a, b, c, x[i+7], 10, 1126891415);
      c = roundI(c, d, a, b, x[i+14], 15, -1416354905); b = roundI(b, c, d, a, x[i+5], 21, -57434055);
      a = roundI(a, b, c, d, x[i+12], 6, 1700485571); d = roundI(d, a, b, c, x[i+3], 10, -1894986606);
      c = roundI(c, d, a, b, x[i+10], 15, -1051523); b = roundI(b, c, d, a, x[i+1], 21, -2054922799);
      a = roundI(a, b, c, d, x[i+8], 6, 1873313359); d = roundI(d, a, b, c, x[i+15], 10, -30611744);
      c = roundI(c, d, a, b, x[i+6], 15, -1560198380); b = roundI(b, c, d, a, x[i+13], 21, 1309151649);
      a = roundI(a, b, c, d, x[i+4], 6, -145523070); d = roundI(d, a, b, c, x[i+11], 10, -1120210379);
      c = roundI(c, d, a, b, x[i+2], 15, 718787259); b = roundI(b, c, d, a, x[i+9], 21, -343485551);
      a = add32(a, pa); b = add32(b, pb); c = add32(c, pc); d = add32(d, pd);
    }
    return [a, b, c, d];
  }
  function hashString(input) {
    if (typeof input !== "string") return "";
    var words = computeMD5Words(strToWords(input), input.length * CHAR_BITS);
    var hex = "0123456789abcdef", out = "";
    for (var i = 0; i < words.length * 4; i++) {
      out += hex.charAt((words[i >> 2] >> ((i % 4) * 8 + 4)) & 0xf) + hex.charAt((words[i >> 2] >> ((i % 4) * 8)) & 0xf);
    }
    return out;
  }

  // ============================================================================
  // 5. Passphrase Clearance & Unlock Mechanisms
  // ============================================================================

  function readQueryParam(name) {
    var search = window.location.search;
    var hash = window.location.hash;
    if (!search && hash && hash.indexOf("?") !== -1) search = "?" + hash.split("?")[1];
    if (search) {
      var m = search.substring(1).match(new RegExp("(^|&)" + name + "=([^&]*)(&|$)", "i"));
      if (m !== null) {
        try { return decodeURIComponent(m[2]); } catch (e) { return unescape(m[2]); }
      }
    }
    return "";
  }

  function hasSessionClearance() {
    try {
      return Boolean(protocolConfig.passphraseHash) &&
        window.sessionStorage.getItem(protocolConfig.sessionStorageKey) === protocolConfig.passphraseHash;
    } catch (e) { return false; }
  }

  function persistSessionClearance() {
    try { window.sessionStorage.setItem(protocolConfig.sessionStorageKey, protocolConfig.passphraseHash); } catch (e) {}
  }

  function clearSessionClearance() {
    try { window.sessionStorage.removeItem(protocolConfig.sessionStorageKey); } catch (e) {}
  }

  function verifyPassphrase(candidate) {
    if (!protocolConfig.passphraseHash || typeof candidate !== "string") return false;
    return hashString(candidate.trim()) === protocolConfig.passphraseHash;
  }

  function unlockProtocol(passphrase, shouldReload) {
    if (!verifyPassphrase(passphrase)) {
      dropEasterEgg("ACCESS DENIED", "Wrong clearance phrase! Nice guess though 😂");
      return { unlocked: false, reason: "invalid passphrase" };
    }
    _unlocked = true;
    stopScanLoop();
    persistSessionClearance();
    dropEasterEgg("CLEARANCE VERIFIED — HI! 👋", "H7-ATP v" + VERSION + " unlocked for this session. Welcome back, operator.");
    if (shouldReload && lockdownRendered) window.location.reload();
    return { unlocked: true, reason: "clearance granted" };
  }

  function bindUnlockListeners(targetWin) {
    if (protocolConfig.enableKeystrokeUnlock) {
      targetWin.addEventListener("keydown", function (evt) {
        if (_unlocked) return;
        var key = evt.key;
        if (!key || key.length !== 1) return;
        keystrokeBuffer = (keystrokeBuffer + key).slice(-MAX_KEY_BUFFER);
        var maxLen = Math.min(keystrokeBuffer.length, 32);
        for (var len = 6; len <= maxLen; len++) {
          var slice = keystrokeBuffer.slice(-len);
          if (verifyPassphrase(slice)) {
            keystrokeBuffer = "";
            unlockProtocol(slice, lockdownRendered);
            break;
          }
        }
      }, true);
    }

    if (protocolConfig.enableTapUnlock) {
      targetWin.addEventListener("touchstart", function (evt) {
        if (_unlocked || !evt.touches || evt.touches.length !== 1) return;
        var touch = evt.touches[0];
        if (touch.clientX > 80 || touch.clientY > 80) return;
        var nowMs = Date.now();
        tapTimestamps.push(nowMs);
        tapTimestamps = tapTimestamps.filter(function (t) { return nowMs - t < 2000; });
        if (tapTimestamps.length >= 5) {
          tapTimestamps = [];
          var entered = window.prompt("H7-ATP Clearance Passphrase:");
          if (entered && unlockProtocol(entered, lockdownRendered).unlocked) {
            window.alert("H7-ATP Unlocked.");
          }
        }
      }, { passive: true });
    }
  }

  // ============================================================================
  // 6. Anti-Tamper Probes (v2.0 — CSP-Safe + Anti-Patch + Anti-Bot)
  // ============================================================================

  class BaseProbe {
    constructor(options) {
      this.type = options.type !== undefined ? options.type : ProbeType.Unknown;
      this.enabled = options.enabled !== undefined ? options.enabled : true;
      if (this.enabled) {
        registeredProbes.push(this);
        this.init();
      }
    }
    triggerTamper(customMsg) {
      if (_unlocked || isWhitelistedLocation()) return;
      if (customMsg) dropEasterEgg("TAMPER DETECTED (PROBE " + this.type + ")", customMsg);
      if (protocolConfig.haltOnTamper) stopScanLoop();
      window.clearTimeout(mobileStopTimerId);
      probeStateMap[this.type] = true;
      protocolConfig.onTamperDetected(this.type, executeDefaultLockdown);
    }
    init() {}
    scan() {}
  }

  class RegexInspectProbe extends BaseProbe {
    constructor() { super({ type: ProbeType.RegexInspect, enabled: runtimeEnv.isQQBrowser || runtimeEnv.isFirefox }); }
    init() {
      var self = this;
      this.lastCallTime = 0;
      this.pattern = /./;
      emitLog.call(nativeConsole, this.pattern);
      this.pattern.toString = function () {
        if (runtimeEnv.isQQBrowser) {
          var now = Date.now();
          if (self.lastCallTime && now - self.lastCallTime < 100) self.triggerTamper("Hi! 👋 Firefox/QQ DevTools spotted.");
          else self.lastCallTime = now;
        } else if (runtimeEnv.isFirefox) {
          self.triggerTamper("Hi! 👋 Caught you peeking in Firefox DevTools 😂");
        }
        return "";
      };
    }
    scan() { emitLog.call(nativeConsole, this.pattern); }
  }

  class ElementGetterProbe extends BaseProbe {
    constructor() { super({ type: ProbeType.ElementGetter }); }
    init() {
      var self = this;
      this.baitEl = document.createElement("div");
      Object.defineProperty(this.baitEl, "id", {
        get: function () {
          self.triggerTamper("You got me! 😂 ...wait no, I got YOU.");
          return "";
        }
      });
    }
    scan() { emitLog.call(nativeConsole, this.baitEl); }
  }

  class ViewportAnomalyProbe extends BaseProbe {
    constructor() { super({ type: ProbeType.ViewportAnomaly, enabled: !runtimeEnv.isIframe && !runtimeEnv.isRealMobile }); }
    init() {
      var self = this;
      this.evaluateViewport();
      window.addEventListener("resize", function () { setTimeout(function () { self.evaluateViewport(); }, 120); }, true);
    }
    scan() { this.evaluateViewport(); }
    evaluateViewport() {
      if (_unlocked || isWhitelistedLocation()) return true;
      var ow = window.outerWidth, iw = window.innerWidth, oh = window.outerHeight, ih = window.innerHeight;
      if (!ow || !oh || !iw || !ih) return true;
      var dockedW = ow - iw > 180;
      var dockedH = oh - ih > 240;
      var spoofed = iw > ow + 20 || ih > oh + 20;
      if (dockedW || dockedH || spoofed) {
        this.triggerTamper("Nice DevTools dock / responsive spoof 😂");
        return false;
      }
      resetProbeFlag(this.type);
      return true;
    }
  }

  class TemporalInspectProbe extends BaseProbe {
    constructor() { super({ type: ProbeType.TemporalInspect, enabled: !runtimeEnv.isIOSChrome && !runtimeEnv.isIOSEdge }); }
    init() {
      var self = this;
      this.hits = 0;
      this.marker = new Date();
      this.marker.toString = function () { self.hits++; return ""; };
    }
    scan() {
      this.hits = 0;
      emitLog.call(nativeConsole, this.marker);
      scrubConsoleOutput();
      if (this.hits >= 2) this.triggerTamper();
    }
  }

  class CallableInspectProbe extends BaseProbe {
    constructor() { super({ type: ProbeType.CallableInspect, enabled: !runtimeEnv.isIOSChrome && !runtimeEnv.isIOSEdge }); }
    init() {
      var self = this;
      this.hits = 0;
      this.marker = function () {};
      this.marker.toString = function () { self.hits++; return ""; };
    }
    scan() {
      this.hits = 0;
      emitLog.call(nativeConsole, this.marker);
      scrubConsoleOutput();
      if (this.hits >= 2) this.triggerTamper();
    }
  }

  // Probe 5: CSP-SAFE Breakpoint Trap (No new Function / unsafe-eval required!)
  class BreakpointTrapProbe extends BaseProbe {
    constructor() { super({ type: ProbeType.BreakpointTrap, enabled: true }); }
    scan() {
      var start = getTimestamp();
      debugger; // eslint-disable-line no-debugger
      if (getTimestamp() - start > 100) {
        this.triggerTamper("Paused on debugger? Hi! 👋 Enjoy seized.html 😂");
      }
    }
  }

  class RenderTimingProbe extends BaseProbe {
    constructor() { super({ type: ProbeType.RenderTiming, enabled: runtimeEnv.isChromium || !runtimeEnv.isRealMobile }); }
    init() { this.peakLogDuration = 0; this.payload = buildBenchmarkPayload(); }
    scan() {
      var self = this;
      var tableMs = measureDuration(function () { emitTable.call(nativeConsole, self.payload); });
      var logMs = measureDuration(function () { emitLog.call(nativeConsole, self.payload); });
      this.peakLogDuration = Math.max(this.peakLogDuration, logMs);
      scrubConsoleOutput();
      if (tableMs > 0 && this.peakLogDuration > 0 && tableMs > 10 * this.peakLogDuration) {
        this.triggerTamper();
      }
    }
  }

  class MobileConsoleProbe extends BaseProbe {
    constructor() { super({ type: ProbeType.MobileConsole }); }
    scan() {
      var eruda = Boolean(window.eruda && window.eruda._devTools && window.eruda._devTools._isShow === true);
      var vcon = Boolean(window._vcOrigConsole && document.querySelector("#__vconsole.vc-toggle"));
      if (eruda || vcon) this.triggerTamper("Mobile Eruda/vConsole detected! 👋");
    }
    static isInjected() { return Boolean(window.eruda) || Boolean(window._vcOrigConsole); }
  }

  // Probe 8 (NEW): Detects monkey-patching of native browser functions
  class NativePatchProbe extends BaseProbe {
    constructor() { super({ type: ProbeType.NativePatch, enabled: true }); }
    isNative(fn) {
      try { return typeof fn === "function" && fnToString.call(fn).indexOf("[native code]") !== -1; }
      catch (e) { return false; }
    }
    scan() {
      if (!this.isNative(window.setInterval) || (nativePerfNow && !this.isNative(performance.now))) {
        this.triggerTamper("Monkey-patching native APIs? Bold move. Respect. 😂");
      }
    }
  }

  // Probe 9 (NEW): Error.stack getter trap (catches DevTools even if breakpoints are deactivated)
  class ErrorStackProbe extends BaseProbe {
    constructor() { super({ type: ProbeType.ErrorStack, enabled: runtimeEnv.isChromium }); }
    scan() {
      var self = this;
      var err = new Error();
      Object.defineProperty(err, "stack", {
        get: function () {
          self.triggerTamper("Deactivated breakpoints? Cute. Error.stack trap says Hi! 👋😂");
          return "";
        }
      });
      emitLog.call(nativeConsole, "%c", err);
    }
  }

  // Probe 10 (NEW): Headless browser / Selenium / Playwright detection
  class AutomationProbe extends BaseProbe {
    constructor() { super({ type: ProbeType.Automation, enabled: !runtimeEnv.isCrawler }); }
    init() { this.scan(); }
    scan() {
      if (navigator.webdriver === true || Boolean(window.__playwright__binding__) || Boolean(window.__puppeteer_evaluation_script__)) {
        this.triggerTamper("Beep boop 🤖 Nice headless automation script!");
      }
    }
  }

  // Probe 11 (NEW): Watches #sys-mk1 watermark against live DOM deletion/hiding
  class DOMWatermarkProbe extends BaseProbe {
    constructor() { super({ type: ProbeType.DOMWatermark, enabled: true }); }
    init() {
      var self = this;
      if (typeof MutationObserver === "undefined") return;
      var observer = new MutationObserver(function () {
        if (_unlocked) return;
        var el = document.getElementById("sys-mk1");
        if (!el) return; // Not mounted yet
        var cs = getComputedStyle(el);
        if (cs.display === "none" || cs.visibility === "hidden" || parseFloat(cs.opacity || "1") <= 0) {
          self.triggerTamper("Hiding #sys-mk1 in Elements? Enjoy the decoy room! 👋😂");
        }
      });
      if (document.body) {
        observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["style", "class"] });
      }
    }
  }

  var ProbeRegistry = {};
  ProbeRegistry[ProbeType.RegexInspect] = RegexInspectProbe;
  ProbeRegistry[ProbeType.ElementGetter] = ElementGetterProbe;
  ProbeRegistry[ProbeType.ViewportAnomaly] = ViewportAnomalyProbe;
  ProbeRegistry[ProbeType.TemporalInspect] = TemporalInspectProbe;
  ProbeRegistry[ProbeType.CallableInspect] = CallableInspectProbe;
  ProbeRegistry[ProbeType.BreakpointTrap] = BreakpointTrapProbe;
  ProbeRegistry[ProbeType.RenderTiming] = RenderTimingProbe;
  ProbeRegistry[ProbeType.MobileConsole] = MobileConsoleProbe;
  ProbeRegistry[ProbeType.NativePatch] = NativePatchProbe;
  ProbeRegistry[ProbeType.ErrorStack] = ErrorStackProbe;
  ProbeRegistry[ProbeType.Automation] = AutomationProbe;
  ProbeRegistry[ProbeType.DOMWatermark] = DOMWatermarkProbe;

  // ============================================================================
  // 7. Lockdown, Scan Loop & DOM Guardrails
  // ============================================================================

  function stopScanLoop() {
    window.clearInterval(scanTimerId);
    window.clearTimeout(mobileStopTimerId);
  }

  function executeDefaultLockdown() {
    if (_unlocked) return;
    stopScanLoop();
    if (protocolConfig.redirectUrl) {
      var target = protocolConfig.redirectUrl;
      try {
        if (target === "seized.html" && SCRIPT_SITE_BASE) target = SCRIPT_SITE_BASE + "seized.html";
        var targetUrl = new URL(target, window.location.href);
        if (!targetUrl.searchParams.has("from")) {
          var ret = targetUrl.origin === window.location.origin
            ? window.location.pathname + window.location.search + window.location.hash
            : window.location.href;
          targetUrl.searchParams.set("from", ret);
        }
        target = targetUrl.toString();
      } catch (e) {}
      window.location.replace(target);
      return;
    }
    lockdownRendered = true;
    document.documentElement.innerText = "H7-ATP // Session Locked. Nice try 😂";
  }

  function startScanLoop() {
    var isPaused = false;
    wrapNativeDialogs(function () { isPaused = true; }, function () { isPaused = false; });
    document.addEventListener("visibilitychange", function () { isPaused = document.hidden; }, false);

    scanTimerId = nativeSetInterval.call(window, function () {
      if (_unlocked || isPaused || isWhitelistedLocation()) return;
      for (var i = 0; i < registeredProbes.length; i++) {
        var probe = registeredProbes[i];
        resetProbeFlag(probe.type);
        probe.scan(scanCycleCount++);
      }
      scrubConsoleOutput();
    }, protocolConfig.scanInterval);
  }

  function mergeConfig(userOptions) {
    var opts = userOptions || {};
    for (var key in protocolConfig) {
      if (!Object.prototype.hasOwnProperty.call(protocolConfig, key)) continue;
      if (opts[key] !== undefined && (typeof protocolConfig[key] === typeof opts[key] || flexibleOptionKeys.indexOf(key) !== -1)) {
        protocolConfig[key] = opts[key];
      }
    }
  }

  function suppressEvent(targetWin, evt) {
    if (!isWhitelistedLocation() && !_unlocked) {
      var e = evt || targetWin.event;
      e.returnValue = false;
      if (typeof e.preventDefault === "function") e.preventDefault();
      return false;
    }
  }

  function attachDOMGuards(targetWin) {
    var isInspect = runtimeEnv.isMacOS
      ? function (e, c) { return e.metaKey && e.altKey && (c === 73 || c === 74 || c === 67); }
      : function (e, c) { return e.ctrlKey && e.shiftKey && (c === 73 || c === 74 || c === 67); };
    var isSource = runtimeEnv.isMacOS
      ? function (e, c) { return (e.metaKey && e.altKey && c === 85) || (e.metaKey && c === 83); }
      : function (e, c) { return e.ctrlKey && (c === 85 || c === 83); };

    targetWin.addEventListener("keydown", function (evt) {
      var e = evt || targetWin.event;
      var code = e.keyCode || e.which;
      if (code === 123 || isInspect(e, code) || isSource(e, code)) return suppressEvent(targetWin, e);
    }, true);

    if (protocolConfig.lockContextMenu) {
      targetWin.addEventListener("contextmenu", function (e) {
        if (e.pointerType !== "touch") return suppressEvent(targetWin, e);
      });
    }
  }

  // ============================================================================
  // 8. Tamper-Resistant Public API & Auto-Init
  // ============================================================================

  function initProtocol(options) {
    if (_active) return { active: false, reason: "already active" };
    analyzeEnvironment();
    mergeConfig(options);
    installHackerHoneypots();
    bindKonamiEasterEgg();

    var queryPass = readQueryParam(protocolConfig.keyParam);
    if (hasSessionClearance() || verifyPassphrase(queryPass)) {
      _unlocked = true;
      persistSessionClearance();
      if (queryPass) {
        try {
          var cleanUrl = new URL(window.location.href);
          cleanUrl.searchParams.delete(protocolConfig.keyParam);
          window.history.replaceState(null, "", cleanUrl.toString());
        } catch (e) {}
      }
      dropEasterEgg("CLEARANCE VERIFIED — HI! 👋", "H7-ATP v" + VERSION + " unlocked via session clearance.");
      return { active: false, reason: "passphrase verified" };
    }

    if (protocolConfig.allowCrawlers && runtimeEnv.isCrawler) {
      return { active: false, reason: "crawler allowed" };
    }

    _active = true;
    bindUnlockListeners(window);
    startScanLoop();
    attachDOMGuards(window);

    var activeIds = protocolConfig.probes === "all" ? Object.keys(ProbeRegistry) : protocolConfig.probes;
    for (var i = 0; i < activeIds.length; i++) {
      var Ctor = ProbeRegistry[activeIds[i]];
      if (typeof Ctor === "function") new Ctor();
    }

    return { active: true, reason: "" };
  }

  // Lock down H7ATP API with getter/setter traps so console tampering fails playfully
  Object.defineProperties(initProtocol, {
    version: { value: VERSION, writable: false, configurable: false },
    ProbeType: { value: Object.freeze(ProbeType), writable: false, configurable: false },
    hash: { value: hashString, writable: false, configurable: false },
    isTampered: { value: isAnyProbeTripped, writable: false, configurable: false },
    isActive: {
      get: function () { return _active; },
      set: function () { dropEasterEgg("YOU GOT ME! 😂", "...just kidding. H7ATP.isActive is read-only 👋"); },
      configurable: false
    },
    isUnlocked: {
      get: function () { return _unlocked; },
      set: function () {
        dropEasterEgg("YOU GOT ME! 😂", "Nice try setting H7ATP.isUnlocked = true! That's a honeypot 👋");
        executeDefaultLockdown();
      },
      configurable: false
    },
    unlock: {
      value: function (passphrase) { return unlockProtocol(passphrase, false); },
      writable: false, configurable: false
    },
    lock: {
      value: function () {
        clearSessionClearance();
        _unlocked = false;
        if (_active) { stopScanLoop(); startScanLoop(); }
        return { locked: true };
      },
      writable: false, configurable: false
    }
  });

  var H7ATP = initProtocol;

  // Auto-init via <script src="js/h7-atp.js" h7-atp-auto></script>
  if (typeof document !== "undefined" && document.querySelector("[h7-atp-auto]")) {
    H7ATP({});
  }

  return H7ATP;
});