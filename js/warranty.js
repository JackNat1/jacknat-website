(function () {
  "use strict";

  var RECORDS_BASE = "/warranty/records/";
  var signinForm = document.getElementById("warranty-signin");
  var signinPanel = document.getElementById("signin-panel");
  var recordPanel = document.getElementById("record-panel");
  var ackForm = document.getElementById("warranty-registration-form");
  var errorBox = document.getElementById("signin-error");
  var pendingBox = document.getElementById("signin-pending");
  var homeInput = document.getElementById("signin-home-code");
  var accessInput = document.getElementById("signin-access-code");
  var dateInput = document.getElementById("ack-date");
  var demoBanner = document.getElementById("demo-banner");
  var equipmentBody = document.getElementById("equipment-body");
  var equipmentEmpty = document.getElementById("equipment-empty");

  function todayISO() {
    var d = new Date();
    var m = String(d.getMonth() + 1).padStart(2, "0");
    var day = String(d.getDate()).padStart(2, "0");
    return d.getFullYear() + "-" + m + "-" + day;
  }

  function normalizeHomeCode(value) {
    return String(value || "").trim().toUpperCase();
  }

  function normalizeAccessCode(value) {
    return String(value || "").trim().toUpperCase().replace(/[-\s]/g, "");
  }

  function bytesToHex(buffer) {
    return Array.from(new Uint8Array(buffer))
      .map(function (b) { return b.toString(16).padStart(2, "0"); })
      .join("");
  }

  function b64ToBytes(value) {
    var binary = atob(value);
    var bytes = new Uint8Array(binary.length);
    for (var i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  }

  function sha256Hex(text) {
    return crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)).then(bytesToHex);
  }

  function setHidden(el, hidden) {
    if (!el) return;
    el.classList.toggle("is-hidden", hidden);
    el.hidden = hidden;
  }

  function showError() {
    if (!errorBox) return;
    errorBox.hidden = false;
    errorBox.textContent =
      "We couldn't find that home. Please check the codes from your handoff packet, or contact us at smart.living@jacknat.com or 657-747-9755.";
  }

  function hideError() {
    if (!errorBox) return;
    errorBox.hidden = true;
    errorBox.textContent = "";
  }

  function stripAccessFromUrl() {
    try {
      var url = new URL(window.location.href);
      if (!url.searchParams.has("k") && !url.searchParams.has("h")) return;
      url.searchParams.delete("k");
      url.searchParams.delete("h");
      var next = url.pathname + (url.search ? url.search : "") + url.hash;
      window.history.replaceState({}, "", next);
    } catch (err) {
      // Ignore URL rewrite failures; the access code is still kept out of the form.
    }
  }

  function textOrEmpty(value) {
    var text = value == null ? "" : String(value).trim();
    return text;
  }

  function fillText(id, value) {
    var el = document.getElementById(id);
    if (!el) return;
    var text = textOrEmpty(value);
    if (el.tagName === "INPUT") {
      el.value = text;
      return;
    }
    el.textContent = text || "Not on file";
    el.classList.toggle("is-empty", !text);
  }

  function fillDevices(devices) {
    if (!equipmentBody) return;
    equipmentBody.replaceChildren();
    var list = Array.isArray(devices) ? devices : [];
    if (equipmentEmpty) setHidden(equipmentEmpty, list.length > 0);
    list.forEach(function (device) {
      var row = document.createElement("tr");
      var labels = {
        type: "Type",
        manufacturer: "Manufacturer",
        model: "Model",
        location: "Location",
        install_date: "Install date",
        serial: "Serial"
      };
      ["type", "manufacturer", "model", "location", "install_date", "serial"].forEach(function (key) {
        var cell = document.createElement("td");
        cell.setAttribute("data-label", labels[key]);
        if (key === "serial") cell.className = "mono nowrap";
        if (key === "install_date") cell.className = "nowrap";
        cell.textContent = textOrEmpty(device && device[key]) || "—";
        row.appendChild(cell);
      });
      equipmentBody.appendChild(row);
    });
  }

  function fillRecord(record) {
    var code = textOrEmpty(record && record.code);
    var address = textOrEmpty(record && record.address);
    var names = textOrEmpty(record && record.buyer_names);
    fillText("display-home-code", code);
    fillText("display-address", address);
    fillText("display-buyer-names", names);
    fillText("display-email", record && record.buyer_email);
    fillText("display-phone", record && record.buyer_phone);
    fillText("field-home-code", code);
    fillText("field-address", address);
    fillText("field-buyer-names", names);
    fillDevices(record && record.devices);
    var isDemo = !!(record && (record.sample || /^DEMO-/.test(code)));
    if (demoBanner) setHidden(demoBanner, !isDemo);
  }

  function showRecord() {
    setHidden(signinPanel, true);
    setHidden(recordPanel, false);
    if (dateInput && !dateInput.value) dateInput.value = todayISO();
    if (recordPanel && recordPanel.scrollIntoView) {
      recordPanel.scrollIntoView({ block: "start" });
    }
  }

  function resetToSignin() {
    setHidden(recordPanel, true);
    setHidden(signinPanel, false);
    if (demoBanner) setHidden(demoBanner, true);
    fillRecord({ code: "", address: "", buyer_names: "", buyer_email: "", buyer_phone: "", devices: [] });
    if (ackForm) ackForm.reset();
    if (dateInput) dateInput.value = todayISO();
    if (accessInput) accessInput.value = "";
    hideError();
    if (homeInput) homeInput.focus();
  }

  function decryptEnvelope(envelope, accessCode) {
    var iterations = Number(envelope && envelope.iterations) || 600000;
    var salt = b64ToBytes(envelope.salt);
    var iv = b64ToBytes(envelope.iv);
    var ciphertext = b64ToBytes(envelope.ciphertext);
    var enc = new TextEncoder();
    return crypto.subtle
      .importKey("raw", enc.encode(normalizeAccessCode(accessCode)), "PBKDF2", false, ["deriveKey"])
      .then(function (passwordKey) {
        return crypto.subtle.deriveKey(
          { name: "PBKDF2", salt: salt, iterations: iterations, hash: "SHA-256" },
          passwordKey,
          { name: "AES-GCM", length: 256 },
          false,
          ["decrypt"]
        );
      })
      .then(function (key) {
        return crypto.subtle.decrypt({ name: "AES-GCM", iv: iv }, key, ciphertext);
      })
      .then(function (plain) {
        return JSON.parse(new TextDecoder().decode(plain));
      });
  }

  function unlock(homeCode, accessCode) {
    var code = normalizeHomeCode(homeCode);
    var access = normalizeAccessCode(accessCode);
    hideError();
    if (!code || access.length < 10) {
      showError();
      return Promise.resolve(false);
    }
    if (pendingBox) pendingBox.hidden = false;
    return sha256Hex(code)
      .then(function (hash) {
        return fetch(RECORDS_BASE + hash + ".json", { cache: "no-store" }).then(function (res) {
          if (!res.ok) throw new Error("not-found");
          return res.json();
        });
      })
      .then(function (envelope) {
        return decryptEnvelope(envelope, access);
      })
      .then(function (record) {
        if (!record || normalizeHomeCode(record.code) !== code) throw new Error("mismatch");
        fillRecord(record);
        showRecord();
        if (accessInput) accessInput.value = "";
        return true;
      })
      .catch(function () {
        showError();
        return false;
      })
      .then(function (ok) {
        if (pendingBox) pendingBox.hidden = true;
        return ok;
      });
  }

  if (dateInput && !dateInput.value) dateInput.value = todayISO();

  if (signinForm) {
    signinForm.addEventListener("submit", function (event) {
      event.preventDefault();
      unlock(homeInput && homeInput.value, accessInput && accessInput.value);
    });
  }

  var resetBtn = document.getElementById("reset-home");
  if (resetBtn) resetBtn.addEventListener("click", resetToSignin);

  if (ackForm) {
    ackForm.addEventListener("submit", function () {
      // Access code is never a form field. Hidden identity fields are already filled.
      if (dateInput && !dateInput.value) dateInput.value = todayISO();
    });
  }

  try {
    var params = new URLSearchParams(window.location.search);
    var qHome = params.get("h") || "";
    var qAccess = params.get("k") || "";
    if (qHome && homeInput) homeInput.value = normalizeHomeCode(qHome);
    if (qHome && qAccess) {
      unlock(qHome, qAccess).then(function () {
        stripAccessFromUrl();
      });
    } else if (qAccess) {
      stripAccessFromUrl();
    }
  } catch (err) {
    // If the query string cannot be read, the typed sign-in form still works.
  }
})();
