/*!
 * H7-ATP (H7 Anti-Tamper Protocol) v1.3.0
 * Cross-device client-side anti-tamper & inspection protection
 */
(function (root, factory) {
  if (typeof exports === "object" && typeof module !== "undefined") {
    module.exports = factory();
  } else if (typeof define === "function" && define.amd) {
    define(factory);
  } else {
    var globalScope =
      typeof globalThis !== "undefined" ? globalThis : root || self;
    globalScope.H7ATP = factory();
    globalScope.H7AntiTamperProtocol = globalScope.H7ATP;
  }
})(this, function () {
  "use strict";

  // ============================================================================
  // 1. Protocol Constants & Runtime State
  // ============================================================================

  var VERSION = "1.3.0";
  var DEFAULT_PASSPHRASE_HASH = "12d728c20cd619119f0f3ade08e7b349"; // Pre-configured clearance hash
  var MAX_KEY_BUFFER = 64;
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
    isIframe: false,
    isDesktop: false,
    isMobile: false,
    isRealMobile: false,
    isQQBrowser: false,
    isFirefox: false,
    isMacOS: false,
    isEdge: false,
    isLegacyEdge: false,
    isIE: false,
    isIOSChrome: false,
    isIOSEdge: false,
    isChromium: false,
    isCrawler: false,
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
    haltOnMobileTimeout: 0, // 0 = never auto-stop (fixes Brave/Chrome mobile emulation bypass)
    haltOnTamper: false,
    probes: [0, 1, 2, 3, 4, 5, 6, 7],
    scrubConsole: true,
    whitelist: null,
    lockIframeAncestors: true,
    allowCrawlers: true,
  };

  var flexibleOptionKeys = ["probes", "onTamperCleared", "whitelist"];

  // ============================================================================
  // 2. Core Utilities & Environment Detection
  // ============================================================================

  function resetProbeFlag(probeId) {
    probeStateMap[probeId] = false;
  }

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
    if (typeof performance !== "undefined" && typeof performance.now === "function") {
      return performance.now();
    }
    return new Date().getTime();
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
    } catch (e) {
      // Restricted environment
    }
  }

  function analyzeEnvironment() {
    var ua = (navigator.userAgent || "").toLowerCase();
    var platform = (navigator.platform || "").toLowerCase();
    var hasToken = function (token) {
      return ua.indexOf(token) !== -1;
    };

    var uaMobile = /(iphone|ipad|ipod|ios|android|mobile)/i.test(ua);
    var platformDesktop = /(win|mac|linux x86_64|x11)/i.test(platform);
    var hasCoarsePointer =
      typeof window.matchMedia === "function" &&
      window.matchMedia("(pointer: coarse)").matches;
    var hasFinePointer =
      typeof window.matchMedia === "function" &&
      window.matchMedia("(any-pointer: fine)").matches;

    // Distinguish a real phone/tablet from desktop DevTools Device Toolbar
    var isRealMobile = uaMobile && !platformDesktop && hasCoarsePointer && !hasFinePointer;
    var isMobile = uaMobile || (typeof navigator.maxTouchPoints === "number" && navigator.maxTouchPoints > 1 && !platformDesktop);
    var isIframe = Boolean(window.top) && window !== window.top;
    var isDesktop = !isRealMobile;
    var isQQBrowser = hasToken("qqbrowser");
    var isFirefox = hasToken("firefox");
    var isMacOS = hasToken("macintosh") || /mac/i.test(platform);
    var isEdge = hasToken("edg") || hasToken("edge");
    var isLegacyEdge = hasToken("edge") && !hasToken("chrome");
    var isIE = isLegacyEdge || hasToken("trident") || hasToken("msie");
    var isIOSChrome = hasToken("crios");
    var isIOSEdge = hasToken("edgios");
    var isChromium = hasToken("chrome") || hasToken("chromium") || hasToken("brave") || isIOSChrome;
    var isCrawler =
      !isMobile &&
      /(googlebot|baiduspider|bingbot|applebot|petalbot|yandexbot|bytespider|chrome-lighthouse|moto g power)/i.test(
        ua
      );

    Object.assign(runtimeEnv, {
      isIframe: isIframe,
      isDesktop: isDesktop,
      isMobile: isMobile,
      isRealMobile: isRealMobile,
      isQQBrowser: isQQBrowser,
      isFirefox: isFirefox,
      isMacOS: isMacOS,
      isEdge: isEdge,
      isLegacyEdge: isLegacyEdge,
      isIE: isIE,
      isIOSChrome: isIOSChrome,
      isIOSEdge: isIOSEdge,
      isChromium: isChromium,
      isCrawler: isCrawler,
    });
  }

  function buildBenchmarkPayload() {
    var record = {};
    for (var i = 0; i < 500; i++) {
      record[String(i)] = String(i);
    }
    var list = [];
    for (var j = 0; j < 50; j++) {
      list.push(record);
    }
    return list;
  }

  function isWhitelistedLocation() {
    var rule = protocolConfig.whitelist;
    if (!rule) return false;
    if (typeof rule === "function") return Boolean(rule());
    if (!rule.length) return false;

    var currentUrl = location.href;
    if (cachedWhitelistHref === currentUrl) {
      return cachedWhitelistResult;
    }

    cachedWhitelistHref = currentUrl;
    var matched = false;
    for (var i = 0; i < rule.length; i++) {
      var entry = rule[i];
      if (typeof entry === "string") {
        if (currentUrl.indexOf(entry) !== -1) {
          matched = true;
          break;
        }
      } else if (entry && typeof entry.test === "function" && entry.test(currentUrl)) {
        matched = true;
        break;
      }
    }

    cachedWhitelistResult = matched;
    return matched;
  }

  // ============================================================================
  // 3. Console Abstraction
  // ============================================================================

  var nativeConsole = window.console || {
    log: function () {},
    table: function () {},
    clear: function () {},
    warn: function () {},
  };

  var emitLog = nativeConsole.log;
  var emitTable = nativeConsole.table;
  var emitClear = nativeConsole.clear;

  function scrubConsoleOutput() {
    if (protocolConfig.scrubConsole && !H7ATP.isUnlocked) {
      try {
        emitClear();
      } catch (e) {}
    }
  }

  // ============================================================================
  // 4. Built-in MD5 Hasher (Passphrase Verification)
  // ============================================================================

  var CHAR_BITS = 8;

  function add32(x, y) {
    var lsw = (x & 0xffff) + (y & 0xffff);
    var msw = (x >> 16) + (y >> 16) + (lsw >> 16);
    return (msw << 16) | (lsw & 0xffff);
  }

  function rotLeft(num, shift) {
    return (num << shift) | (num >>> (32 - shift));
  }

  function roundCommon(q, a, b, x, s, t) {
    return add32(rotLeft(add32(add32(a, q), add32(x, t)), s), b);
  }

  function roundF(a, b, c, d, x, s, t) {
    return roundCommon((b & c) | (~b & d), a, b, x, s, t);
  }

  function roundG(a, b, c, d, x, s, t) {
    return roundCommon((b & d) | (c & ~d), a, b, x, s, t);
  }

  function roundH(a, b, c, d, x, s, t) {
    return roundCommon(b ^ c ^ d, a, b, x, s, t);
  }

  function roundI(a, b, c, d, x, s, t) {
    return roundCommon(c ^ (b | ~d), a, b, x, s, t);
  }

  function strToWords(str) {
    var words = [];
    var mask = (1 << CHAR_BITS) - 1;
    for (var i = 0; i < str.length * CHAR_BITS; i += CHAR_BITS) {
      words[i >> 5] |= (str.charCodeAt(i / CHAR_BITS) & mask) << (i % 32);
    }
    return words;
  }

  function computeMD5Words(x, bitLen) {
    x[bitLen >> 5] |= 0x80 << (bitLen % 32);
    x[(((bitLen + 64) >>> 9) << 4) + 14] = bitLen;

    var a = 1732584193;
    var b = -271733879;
    var c = -1732584194;
    var d = 271733878;

    for (var i = 0; i < x.length; i += 16) {
      var prevA = a;
      var prevB = b;
      var prevC = c;
      var prevD = d;

      a = roundF(a, b, c, d, x[i + 0], 7, -680876936);
      d = roundF(d, a, b, c, x[i + 1], 12, -389564586);
      c = roundF(c, d, a, b, x[i + 2], 17, 606105819);
      b = roundF(b, c, d, a, x[i + 3], 22, -1044525330);
      a = roundF(a, b, c, d, x[i + 4], 7, -176418897);
      d = roundF(d, a, b, c, x[i + 5], 12, 1200080426);
      c = roundF(c, d, a, b, x[i + 6], 17, -1473231341);
      b = roundF(b, c, d, a, x[i + 7], 22, -45705983);
      a = roundF(a, b, c, d, x[i + 8], 7, 1770035416);
      d = roundF(d, a, b, c, x[i + 9], 12, -1958414417);
      c = roundF(c, d, a, b, x[i + 10], 17, -42063);
      b = roundF(b, c, d, a, x[i + 11], 22, -1990404162);
      a = roundF(a, b, c, d, x[i + 12], 7, 1804603682);
      d = roundF(d, a, b, c, x[i + 13], 12, -40341101);
      c = roundF(c, d, a, b, x[i + 14], 17, -1502002290);
      b = roundF(b, c, d, a, x[i + 15], 22, 1236535329);

      a = roundG(a, b, c, d, x[i + 1], 5, -165796510);
      d = roundG(d, a, b, c, x[i + 6], 9, -1069501632);
      c = roundG(c, d, a, b, x[i + 11], 14, 643717713);
      b = roundG(b, c, d, a, x[i + 0], 20, -373897302);
      a = roundG(a, b, c, d, x[i + 5], 5, -701558691);
      d = roundG(d, a, b, c, x[i + 10], 9, 38016083);
      c = roundG(c, d, a, b, x[i + 15], 14, -660478335);
      b = roundG(b, c, d, a, x[i + 4], 20, -405537848);
      a = roundG(a, b, c, d, x[i + 9], 5, 568446438);
      d = roundG(d, a, b, c, x[i + 14], 9, -1019803690);
      c = roundG(c, d, a, b, x[i + 3], 14, -187363961);
      b = roundG(b, c, d, a, x[i + 8], 20, 1163531501);
      a = roundG(a, b, c, d, x[i + 13], 5, -1444681467);
      d = roundG(d, a, b, c, x[i + 2], 9, -51403784);
      c = roundG(c, d, a, b, x[i + 7], 14, 1735328473);
      b = roundG(b, c, d, a, x[i + 12], 20, -1926607734);

      a = roundH(a, b, c, d, x[i + 5], 4, -378558);
      d = roundH(d, a, b, c, x[i + 8], 11, -2022574463);
      c = roundH(c, d, a, b, x[i + 11], 16, 1839030562);
      b = roundH(b, c, d, a, x[i + 14], 23, -35309556);
      a = roundH(a, b, c, d, x[i + 1], 4, -1530992060);
      d = roundH(d, a, b, c, x[i + 4], 11, 1272893353);
      c = roundH(c, d, a, b, x[i + 7], 16, -155497632);
      b = roundH(b, c, d, a, x[i + 10], 23, -1094730640);
      a = roundH(a, b, c, d, x[i + 13], 4, 681279174);
      d = roundH(d, a, b, c, x[i + 0], 11, -358537222);
      c = roundH(c, d, a, b, x[i + 3], 16, -722521979);
      b = roundH(b, c, d, a, x[i + 6], 23, 76029189);
      a = roundH(a, b, c, d, x[i + 9], 4, -640364487);
      d = roundH(d, a, b, c, x[i + 12], 11, -421815835);
      c = roundH(c, d, a, b, x[i + 15], 16, 530742520);
      b = roundH(b, c, d, a, x[i + 2], 23, -995338651);

      a = roundI(a, b, c, d, x[i + 0], 6, -198630844);
      d = roundI(d, a, b, c, x[i + 7], 10, 1126891415);
      c = roundI(c, d, a, b, x[i + 14], 15, -1416354905);
      b = roundI(b, c, d, a, x[i + 5], 21, -57434055);
      a = roundI(a, b, c, d, x[i + 12], 6, 1700485571);
      d = roundI(d, a, b, c, x[i + 3], 10, -1894986606);
      c = roundI(c, d, a, b, x[i + 10], 15, -1051523);
      b = roundI(b, c, d, a, x[i + 1], 21, -2054922799);
      a = roundI(a, b, c, d, x[i + 8], 6, 1873313359);
      d = roundI(d, a, b, c, x[i + 15], 10, -30611744);
      c = roundI(c, d, a, b, x[i + 6], 15, -1560198380);
      b = roundI(b, c, d, a, x[i + 13], 21, 1309151649);
      a = roundI(a, b, c, d, x[i + 4], 6, -145523070);
      d = roundI(d, a, b, c, x[i + 11], 10, -1120210379);
      c = roundI(c, d, a, b, x[i + 2], 15, 718787259);
      b = roundI(b, c, d, a, x[i + 9], 21, -343485551);

      a = add32(a, prevA);
      b = add32(b, prevB);
      c = add32(c, prevC);
      d = add32(d, prevD);
    }

    return [a, b, c, d];
  }

  function hashString(input) {
    if (typeof input !== "string") return "";
    var words = computeMD5Words(strToWords(input), input.length * CHAR_BITS);
    var hex = "0123456789abcdef";
    var output = "";
    for (var i = 0; i < words.length * 4; i++) {
      output +=
        hex.charAt((words[i >> 2] >> ((i % 4) * 8 + 4)) & 0xf) +
        hex.charAt((words[i >> 2] >> ((i % 4) * 8)) & 0xf);
    }
    return output;
  }

  // ============================================================================
  // 5. Passphrase Clearance & Unlock Mechanisms
  // ============================================================================

  function readQueryParam(name) {
    var search = window.location.search;
    var hash = window.location.hash;

    if (!search && hash && hash.indexOf("?") !== -1) {
      search = "?" + hash.split("?")[1];
    }

    if (search) {
      var regex = new RegExp("(^|&)" + name + "=([^&]*)(&|$)", "i");
      var match = search.substring(1).match(regex);
      if (match !== null) {
        try {
          return decodeURIComponent(match[2]);
        } catch (e) {
          return unescape(match[2]);
        }
      }
    }
    return "";
  }

  function hasSessionClearance() {
    try {
      return (
        Boolean(protocolConfig.passphraseHash) &&
        window.sessionStorage.getItem(protocolConfig.sessionStorageKey) ===
          protocolConfig.passphraseHash
      );
    } catch (e) {
      return false;
    }
  }

  function persistSessionClearance() {
    try {
      window.sessionStorage.setItem(
        protocolConfig.sessionStorageKey,
        protocolConfig.passphraseHash
      );
    } catch (e) {}
  }

  function clearSessionClearance() {
    try {
      window.sessionStorage.removeItem(protocolConfig.sessionStorageKey);
    } catch (e) {}
  }

  function verifyPassphrase(candidate) {
    if (!protocolConfig.passphraseHash || typeof candidate !== "string") {
      return false;
    }
    return hashString(candidate.trim()) === protocolConfig.passphraseHash;
  }

  function unlockProtocol(passphrase, shouldReload) {
    if (!verifyPassphrase(passphrase)) {
      return { unlocked: false, reason: "invalid passphrase" };
    }

    H7ATP.isUnlocked = true;
    stopScanLoop();
    persistSessionClearance();

    try {
      nativeConsole.warn("[H7-ATP] Clearance verified. Anti-Tamper Protocol unlocked for this session.");
    } catch (e) {}

    if (shouldReload && lockdownRendered) {
      window.location.reload();
    }

    return { unlocked: true, reason: "clearance granted" };
  }

  function bindUnlockListeners(targetWin) {
    // 1. Silent keyboard passphrase listener (type passphrase anywhere on page)
    if (protocolConfig.enableKeystrokeUnlock) {
      targetWin.addEventListener(
        "keydown",
        function (evt) {
          if (H7ATP.isUnlocked) return;
          var key = evt.key;
          if (!key || key.length !== 1) return;

          keystrokeBuffer += key;
          if (keystrokeBuffer.length > MAX_KEY_BUFFER) {
            keystrokeBuffer = keystrokeBuffer.slice(-MAX_KEY_BUFFER);
          }

          // Check trailing substrings of length 6..32 against the stored hash
          var maxLen = Math.min(keystrokeBuffer.length, 32);
          for (var len = 6; len <= maxLen; len++) {
            var slice = keystrokeBuffer.slice(-len);
            if (verifyPassphrase(slice)) {
              keystrokeBuffer = "";
              unlockProtocol(slice, lockdownRendered);
              break;
            }
          }
        },
        true
      );
    }

    // 2. Mobile/Touch corner 5-tap unlock trigger (top-left 80x80px corner)
    if (protocolConfig.enableTapUnlock) {
      targetWin.addEventListener(
        "touchstart",
        function (evt) {
          if (H7ATP.isUnlocked || !evt.touches || evt.touches.length !== 1) return;
          var touch = evt.touches[0];
          if (touch.clientX > 80 || touch.clientY > 80) return;

          var nowMs = new Date().getTime();
          tapTimestamps.push(nowMs);
          tapTimestamps = tapTimestamps.filter(function (t) {
            return nowMs - t < 2000;
          });

          if (tapTimestamps.length >= 5) {
            tapTimestamps = [];
            var entered = window.prompt("H7-ATP Clearance Passphrase:");
            if (entered) {
              var result = unlockProtocol(entered, lockdownRendered);
              if (result.unlocked) {
                window.alert("H7-ATP Unlocked.");
              }
            }
          }
        },
        { passive: true }
      );
    }
  }

  // ============================================================================
  // 6. Base Probe & Concrete Anti-Tamper Probes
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

    triggerTamper() {
      if (H7ATP.isUnlocked || isWhitelistedLocation()) return;

      try {
        nativeConsole.warn("[H7-ATP] Tamper detected (probe=" + this.type + ")");
      } catch (e) {}

      if (protocolConfig.haltOnTamper) {
        stopScanLoop();
      }
      window.clearTimeout(mobileStopTimerId);
      probeStateMap[this.type] = true;
      protocolConfig.onTamperDetected(this.type, executeDefaultLockdown);
    }

    init() {}
    scan() {}
  }

  // Probe 0: RegExp toString trap (Firefox & QQBrowser)
  class RegexInspectProbe extends BaseProbe {
    constructor() {
      super({
        type: ProbeType.RegexInspect,
        enabled: runtimeEnv.isQQBrowser || runtimeEnv.isFirefox,
      });
    }

    init() {
      var self = this;
      this.lastCallTime = 0;
      this.pattern = /./;
      emitLog(this.pattern);
      this.pattern.toString = function () {
        if (runtimeEnv.isQQBrowser) {
          var current = new Date().getTime();
          if (self.lastCallTime && current - self.lastCallTime < 100) {
            self.triggerTamper();
          } else {
            self.lastCallTime = current;
          }
        } else if (runtimeEnv.isFirefox) {
          self.triggerTamper();
        }
        return "";
      };
    }

    scan() {
      emitLog(this.pattern);
    }
  }

  // Probe 1: DOM Element id getter trap
  class ElementGetterProbe extends BaseProbe {
    constructor() {
      super({ type: ProbeType.ElementGetter });
    }

    init() {
      var self = this;
      this.baitEl = document.createElement("div");
      Object.defineProperty(this.baitEl, "id", {
        get: function () {
          self.triggerTamper();
          return "";
        },
      });
    }

    scan() {
      emitLog(this.baitEl);
    }
  }

  // Probe 2: Viewport Anomaly (Fixed for Windows DPI scaling + Brave Responsive Mode)
  class ViewportAnomalyProbe extends BaseProbe {
    constructor() {
      super({
        type: ProbeType.ViewportAnomaly,
        enabled: !runtimeEnv.isIframe && !runtimeEnv.isRealMobile,
      });
    }

    init() {
      var self = this;
      this.evaluateViewport();
      window.addEventListener(
        "resize",
        function () {
          setTimeout(function () {
            self.evaluateViewport();
          }, 120);
        },
        true
      );
    }

    scan() {
      this.evaluateViewport();
    }

    evaluateViewport() {
      if (H7ATP.isUnlocked || isWhitelistedLocation()) return true;

      var outerW = window.outerWidth;
      var innerW = window.innerWidth;
      var outerH = window.outerHeight;
      var innerH = window.innerHeight;

      if (!outerW || !outerH || !innerW || !innerH) return true;

      // Case A: Docked DevTools panel shrinks inner viewport noticeably below outer window
      // (Uses CSS-pixel delta directly — avoids the Windows 125%/150% DPR multiplication bug)
      var dockedWidthGap = outerW - innerW > 180;
      var dockedHeightGap = outerH - innerH > 240;

      // Case B: Brave/Chrome Device Toolbar / Responsive Mode spoofing resolution
      // (e.g. 1638x1246 viewport emulated inside a smaller desktop window)
      var spoofedViewport = innerW > outerW + 20 || innerH > outerH + 20;

      if (dockedWidthGap || dockedHeightGap || spoofedViewport) {
        this.triggerTamper();
        return false;
      }

      resetProbeFlag(this.type);
      return true;
    }
  }

  // Probe 3: Date.toString console formatting trap
  class TemporalInspectProbe extends BaseProbe {
    constructor() {
      super({
        type: ProbeType.TemporalInspect,
        enabled: !runtimeEnv.isIOSChrome && !runtimeEnv.isIOSEdge,
      });
    }

    init() {
      var self = this;
      this.hits = 0;
      this.marker = new Date();
      this.marker.toString = function () {
        self.hits++;
        return "";
      };
    }

    scan() {
      this.hits = 0;
      emitLog(this.marker);
      scrubConsoleOutput();
      if (this.hits >= 2) {
        this.triggerTamper();
      }
    }
  }

  // Probe 4: Function.toString console formatting trap
  class CallableInspectProbe extends BaseProbe {
    constructor() {
      super({
        type: ProbeType.CallableInspect,
        enabled: !runtimeEnv.isIOSChrome && !runtimeEnv.isIOSEdge,
      });
    }

    init() {
      var self = this;
      this.hits = 0;
      this.marker = function () {};
      this.marker.toString = function () {
        self.hits++;
        return "";
      };
    }

    scan() {
      this.hits = 0;
      emitLog(this.marker);
      scrubConsoleOutput();
      if (this.hits >= 2) {
        this.triggerTamper();
      }
    }
  }

  // Probe 5: Breakpoint Timing Trap (Works on Brave Responsive Mode, undocked DevTools, Elements tab, all browsers)
  class BreakpointTrapProbe extends BaseProbe {
    constructor() {
      super({
        type: ProbeType.BreakpointTrap,
        enabled: true,
      });
    }

    init() {
      // Dynamic Function prevents minifiers from stripping the debugger statement
      this.trapFn = new Function("deb" + "ugger;");
    }

    scan() {
      var start = getTimestamp();
      this.trapFn();
      if (getTimestamp() - start > 100) {
        this.triggerTamper();
      }
    }
  }

  // Probe 6: Console Render Timing (console.table vs console.log delta)
  class RenderTimingProbe extends BaseProbe {
    constructor() {
      super({
        type: ProbeType.RenderTiming,
        enabled: runtimeEnv.isChromium || !runtimeEnv.isRealMobile,
      });
    }

    init() {
      this.peakLogDuration = 0;
      this.payload = buildBenchmarkPayload();
    }

    scan() {
      var self = this;
      var tableMs = measureDuration(function () {
        emitTable(self.payload);
      });
      var logMs = measureDuration(function () {
        emitLog(self.payload);
      });

      this.peakLogDuration = Math.max(this.peakLogDuration, logMs);
      scrubConsoleOutput();

      if (tableMs === 0 || this.peakLogDuration === 0) {
        return false;
      }
      if (tableMs > 10 * this.peakLogDuration) {
        this.triggerTamper();
      }
    }
  }

  // Probe 7: Mobile Injected DevTools (Eruda / vConsole)
  class MobileConsoleProbe extends BaseProbe {
    constructor() {
      super({ type: ProbeType.MobileConsole });
    }

    scan() {
      var erudaVisible = Boolean(
        window.eruda &&
          window.eruda._devTools &&
          window.eruda._devTools._isShow === true
      );
      var vConsoleVisible = Boolean(
        window._vcOrigConsole &&
          document.querySelector("#__vconsole.vc-toggle")
      );

      if (erudaVisible || vConsoleVisible) {
        this.triggerTamper();
      }
    }

    static isInjected() {
      return Boolean(window.eruda) || Boolean(window._vcOrigConsole);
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

  // ============================================================================
  // 7. Lockdown Action, Scan Loop & DOM Guardrails
  // ============================================================================

  function stopScanLoop() {
    window.clearInterval(scanTimerId);
    window.clearTimeout(mobileStopTimerId);
  }

  function buildDefaultLockdownHTML() {
    return (
      '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8">' +
      '<meta name="viewport" content="width=device-width,initial-scale=1">' +
      "<title>H7-ATP // Access Restricted</title>" +
      "<style>" +
      "*{box-sizing:border-box;margin:0;padding:0}" +
      "body{background:#09090b;color:#f4f4f5;font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace;" +
      "min-height:100vh;display:flex;align-items:center;justify-content:center;padding:24px}" +
      ".box{max-width:440px;width:100%;border:1px solid #27272a;background:#111114;padding:32px;border-radius:12px;text-align:center}" +
      ".tag{display:inline-block;font-size:11px;letter-spacing:.14em;color:#ef4444;border:1px solid rgba(239,68,68,.35);" +
      "background:rgba(239,68,68,.08);padding:4px 10px;border-radius:999px;margin-bottom:18px}" +
      "h1{font-size:20px;font-weight:600;margin-bottom:10px;letter-spacing:-.01em}" +
      "p{font-size:13px;color:#a1a1aa;line-height:1.6;margin-bottom:22px}" +
      ".row{display:flex;gap:8px}" +
      "input{flex:1;background:#09090b;border:1px solid #27272a;color:#f4f4f5;padding:10px 12px;border-radius:8px;font-size:13px;outline:none}" +
      "input:focus{border-color:#52525b}" +
      "button{background:#f4f4f5;color:#09090b;border:none;padding:10px 16px;border-radius:8px;font-size:13px;font-weight:600;cursor:pointer}" +
      "button:hover{opacity:.9}" +
      ".msg{margin-top:12px;font-size:12px;color:#ef4444;min-height:16px}" +
      "</style></head><body>" +
      '<div class="box">' +
      '<div class="tag">H7 ANTI-TAMPER PROTOCOL</div>' +
      "<h1>Session Locked</h1>" +
      "<p>Inspection or tampering was detected on this client. Close developer tools or enter clearance passphrase to continue.</p>" +
      '<div class="row">' +
      '<input id="h7-atp-pass" type="password" placeholder="Enter passphrase..." autocomplete="off">' +
      '<button id="h7-atp-btn" type="button">Unlock</button>' +
      "</div>" +
      '<div id="h7-atp-msg" class="msg"></div>' +
      "</div></body></html>"
    );
  }

  function wireLockdownUnlockUI() {
    var input = document.getElementById("h7-atp-pass");
    var btn = document.getElementById("h7-atp-btn");
    var msg = document.getElementById("h7-atp-msg");
    if (!input || !btn) return;

    function attemptUnlock() {
      var res = unlockProtocol(input.value, true);
      if (!res.unlocked && msg) {
        msg.textContent = "Invalid passphrase.";
        input.value = "";
        input.focus();
      }
    }

    btn.addEventListener("click", attemptUnlock);
    input.addEventListener("keydown", function (e) {
      if (e.key === "Enter") attemptUnlock();
    });
  }

  function executeDefaultLockdown() {
    if (H7ATP.isUnlocked) return;

    stopScanLoop();

    if (protocolConfig.redirectUrl) {
      var target = protocolConfig.redirectUrl;
      try {
        if (target === "seized.html" && SCRIPT_SITE_BASE) {
          target = SCRIPT_SITE_BASE + "seized.html";
        }
        var targetUrl = new URL(target, window.location.href);
        if (!targetUrl.searchParams.has("from")) {
          var returnVal =
            targetUrl.origin === window.location.origin
              ? window.location.pathname + window.location.search + window.location.hash
              : window.location.href;
          targetUrl.searchParams.set("from", returnVal);
        }
        target = targetUrl.toString();
      } catch (e) {}
      window.location.replace(target);
      return;
    }

    if (protocolConfig.fallbackUrl) {
      try {
        window.opener = null;
        window.open("", "_self");
        window.close();
        window.history.back();
      } catch (e) {}
      setTimeout(function () {
        window.location.href = protocolConfig.fallbackUrl;
      }, 500);
      return;
    }

    var html = protocolConfig.lockdownHTML || buildDefaultLockdownHTML();
    lockdownRendered = true;
    try {
      document.documentElement.innerHTML = html;
      wireLockdownUnlockUI();
    } catch (e) {
      document.documentElement.innerText =
        "H7-ATP // Session Locked. Tampering detected.";
    }
  }

  function startScanLoop(instance) {
    var isPaused = false;
    var pause = function () {
      isPaused = true;
    };
    var resume = function () {
      isPaused = false;
    };

    wrapNativeDialogs(pause, resume);

    var hiddenVal, visibilityEvt, visibilityProp;
    var doc = document;

    if (doc.hidden !== undefined) {
      hiddenVal = "hidden";
      visibilityEvt = "visibilitychange";
      visibilityProp = "visibilityState";
    } else if (doc.mozHidden !== undefined) {
      hiddenVal = "mozHidden";
      visibilityEvt = "mozvisibilitychange";
      visibilityProp = "mozVisibilityState";
    } else if (doc.msHidden !== undefined) {
      hiddenVal = "msHidden";
      visibilityEvt = "msvisibilitychange";
      visibilityProp = "msVisibilityState";
    } else if (doc.webkitHidden !== undefined) {
      hiddenVal = "webkitHidden";
      visibilityEvt = "webkitvisibilitychange";
      visibilityProp = "webkitVisibilityState";
    }

    var handleVisibility = function () {
      if (doc[visibilityProp] === hiddenVal) {
        pause();
      } else {
        resume();
      }
    };

    if (visibilityEvt) {
      doc.removeEventListener(visibilityEvt, handleVisibility, false);
      doc.addEventListener(visibilityEvt, handleVisibility, false);
    }

    scanTimerId = window.setInterval(function () {
      if (instance.isUnlocked || isPaused || isWhitelistedLocation()) {
        return;
      }

      for (var i = 0; i < registeredProbes.length; i++) {
        var probe = registeredProbes[i];
        resetProbeFlag(probe.type);
        probe.scan(scanCycleCount++);
      }

      scrubConsoleOutput();

      if (typeof protocolConfig.onTamperCleared === "function") {
        var previouslyTripped = isTamperActive;
        if (!isAnyProbeTripped() && previouslyTripped) {
          protocolConfig.onTamperCleared();
        }
      }
    }, protocolConfig.scanInterval);

    // Optional mobile timeout (disabled by default when 0)
    if (protocolConfig.haltOnMobileTimeout > 0) {
      mobileStopTimerId = setTimeout(function () {
        if (runtimeEnv.isRealMobile && !MobileConsoleProbe.isInjected()) {
          stopScanLoop();
        }
      }, protocolConfig.haltOnMobileTimeout);
    }
  }

  function mergeConfig(userOptions) {
    var opts = userOptions || {};
    for (var key in protocolConfig) {
      if (!Object.prototype.hasOwnProperty.call(protocolConfig, key)) continue;
      if (
        opts[key] !== undefined &&
        (typeof protocolConfig[key] === typeof opts[key] ||
          flexibleOptionKeys.indexOf(key) !== -1)
      ) {
        protocolConfig[key] = opts[key];
      }
    }

    if (
      typeof protocolConfig.onTamperCleared === "function" &&
      protocolConfig.haltOnTamper === true
    ) {
      protocolConfig.haltOnTamper = false;
      try {
        nativeConsole.warn(
          "[H7-ATP] haltOnTamper is ignored when onTamperCleared is configured."
        );
      } catch (e) {}
    }
  }

  function suppressEvent(targetWin, evt) {
    if (!isWhitelistedLocation() && !H7ATP.isUnlocked) {
      var e = evt || targetWin.event;
      e.returnValue = false;
      if (typeof e.preventDefault === "function") {
        e.preventDefault();
      }
      return false;
    }
  }

  function guardEvent(targetWin, eventName) {
    targetWin.addEventListener(eventName, function (e) {
      return suppressEvent(targetWin, e);
    });
  }

  function attachDOMGuards(targetWin) {
    var KEY_C = 67;
    var KEY_I = 73;
    var KEY_J = 74;
    var KEY_S = 83;
    var KEY_U = 85;
    var KEY_F12 = 123;

    var isInspectCombo = runtimeEnv.isMacOS
      ? function (e, code) {
          return e.metaKey && e.altKey && (code === KEY_I || code === KEY_J || code === KEY_C);
        }
      : function (e, code) {
          return e.ctrlKey && e.shiftKey && (code === KEY_I || code === KEY_J || code === KEY_C);
        };

    var isSourceOrSaveCombo = runtimeEnv.isMacOS
      ? function (e, code) {
          return (e.metaKey && e.altKey && code === KEY_U) || (e.metaKey && code === KEY_S);
        }
      : function (e, code) {
          return e.ctrlKey && (code === KEY_U || code === KEY_S);
        };

    targetWin.addEventListener(
      "keydown",
      function (evt) {
        var e = evt || targetWin.event;
        var code = e.keyCode || e.which;
        if (code === KEY_F12 || isInspectCombo(e, code) || isSourceOrSaveCombo(e, code)) {
          return suppressEvent(targetWin, e);
        }
      },
      true
    );

    if (protocolConfig.lockContextMenu) {
      targetWin.addEventListener("contextmenu", function (e) {
        if (e.pointerType !== "touch") {
          return suppressEvent(targetWin, e);
        }
      });
    }

    if (protocolConfig.lockSelect) guardEvent(targetWin, "selectstart");
    if (protocolConfig.lockCopy) guardEvent(targetWin, "copy");
    if (protocolConfig.lockCut) guardEvent(targetWin, "cut");
    if (protocolConfig.lockPaste) guardEvent(targetWin, "paste");
  }

  // ============================================================================
  // 8. Public Entry Point & Auto-Init
  // ============================================================================

  var H7ATP = Object.assign(
    function initProtocol(options) {
      var makeStatus = function (reason) {
        var msg = reason || "";
        return { active: !msg, reason: msg };
      };

      if (H7ATP.isActive) {
        return makeStatus("already active");
      }

      analyzeEnvironment();

      if (runtimeEnv.isIE) {
        emitLog = function () {
          return nativeConsole.log.apply(nativeConsole, arguments);
        };
        emitTable = function () {
          return nativeConsole.table.apply(nativeConsole, arguments);
        };
        emitClear = function () {
          return nativeConsole.clear();
        };
      } else {
        emitLog = nativeConsole.log;
        emitTable = nativeConsole.table;
        emitClear = nativeConsole.clear;
      }

      mergeConfig(options);

      // 1. Check existing session clearance or URL passphrase (?h7key=...)
      var queryPassphrase = readQueryParam(protocolConfig.keyParam);
      if (hasSessionClearance() || verifyPassphrase(queryPassphrase)) {
        H7ATP.isUnlocked = true;
        persistSessionClearance();
        if (queryPassphrase) {
          try {
            var cleanUrl = new URL(window.location.href);
            cleanUrl.searchParams.delete(protocolConfig.keyParam);
            window.history.replaceState(null, "", cleanUrl.toString());
          } catch (e) {}
        }
        return makeStatus("passphrase verified");
      }

      // 2. Allow search engine crawlers if enabled
      if (protocolConfig.allowCrawlers && runtimeEnv.isCrawler) {
        return makeStatus("crawler allowed");
      }

      H7ATP.isActive = true;

      // Bind interactive passphrase unlock listeners (keyboard + mobile 5-tap)
      bindUnlockListeners(window);

      // Start scanning loop
      startScanLoop(H7ATP);

      // Attach DOM shortcut & contextmenu guards
      attachDOMGuards(window);
      var topWin = window.top;
      var parentWin = window.parent;
      if (
        protocolConfig.lockIframeAncestors &&
        topWin &&
        parentWin &&
        topWin !== window
      ) {
        while (parentWin !== topWin) {
          try {
            attachDOMGuards(parentWin);
          } catch (e) {
            break;
          }
          parentWin = parentWin.parent;
        }
        try {
          attachDOMGuards(topWin);
        } catch (e) {}
      }

      // Instantiate configured probes
      var activeProbeIds =
        protocolConfig.probes === "all"
          ? Object.keys(ProbeRegistry)
          : protocolConfig.probes;

      for (var i = 0; i < activeProbeIds.length; i++) {
        var ProbeCtor = ProbeRegistry[activeProbeIds[i]];
        if (typeof ProbeCtor === "function") {
          new ProbeCtor();
        }
      }

      return makeStatus("");
    },
    {
      isActive: false,
      isUnlocked: false,
      version: VERSION,
      ProbeType: ProbeType,
      hash: hashString,
      isTampered: isAnyProbeTripped,
      unlock: function (passphrase) {
        return unlockProtocol(passphrase, false);
      },
      lock: function () {
        clearSessionClearance();
        H7ATP.isUnlocked = false;
        if (H7ATP.isActive) {
          stopScanLoop();
          startScanLoop(H7ATP);
        }
        return { locked: true };
      },
    }
  );

  // Auto-initialization via <script src="H7-ATP.js" h7-atp-auto ...></script>
  function readAutoInitAttributes() {
    if (typeof window === "undefined" || !window.document) return null;
    var tag = document.querySelector("[h7-atp-auto]");
    if (!tag) return null;

    var boolAttrs = [
      "lock-context-menu",
      "lock-select",
      "lock-copy",
      "lock-cut",
      "lock-paste",
      "scrub-console",
      "enable-keystroke-unlock",
      "enable-tap-unlock",
    ];
    var intAttrs = ["scan-interval", "halt-on-mobile-timeout"];
    var allAttrs = [
      "passphrase-hash",
      "redirect-url",
      "fallback-url",
      "key-param",
      "probes",
      "lockdown-html",
    ].concat(boolAttrs, intAttrs);

    var toCamel = function (str) {
      return str.replace(/-([a-z])/g, function (_, ch) {
        return ch.toUpperCase();
      });
    };

    var cfg = {};
    allAttrs.forEach(function (attr) {
      var val = tag.getAttribute(attr);
      if (val !== null) {
        if (intAttrs.indexOf(attr) !== -1) {
          val = parseInt(val, 10);
        } else if (boolAttrs.indexOf(attr) !== -1) {
          val = val !== "false";
        } else if (attr === "probes" && val !== "all") {
          val = val.split(/\s+/).map(function (n) {
            return parseInt(n, 10);
          });
        }
        cfg[toCamel(attr)] = val;
      }
    });

    return cfg;
  }

  var autoCfg = readAutoInitAttributes();
  if (autoCfg) {
    H7ATP(autoCfg);
  }

  return H7ATP;
});
