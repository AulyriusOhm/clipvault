(function () {
  "use strict";

  var video = document.querySelector(".player__video");
  if (!video) {
    return;
  }

  var play = document.querySelector("[data-play]");
  var big = document.querySelector("[data-big]");
  var volume = document.querySelector("[data-volume]");
  var range = document.querySelector("[data-volume-range]");
  var time = document.querySelector("[data-time]");
  var scrub = document.querySelector("[data-scrub]");
  var fill = document.querySelector("[data-fill]");
  var fullscreen = document.querySelector("[data-fullscreen]");
  var player = document.querySelector(".player");

  function mmss(value) {
    if (!isFinite(value) || value < 0) {
      return "0:00";
    }
    var total = Math.floor(value);
    var m = Math.floor(total / 60);
    var s = total % 60;
    return m + ":" + (s < 10 ? "0" + s : s);
  }

  function refreshTime() {
    if (time && isFinite(video.duration)) {
      time.textContent = mmss(video.currentTime) + " / " + mmss(video.duration);
    }
    if (scrub && isFinite(video.duration) && video.duration > 0) {
      var pct = (video.currentTime / video.duration) * 100;
      if (fill) {
        fill.style.width = pct + "%";
      }
      scrub.setAttribute("aria-valuenow", String(Math.round(pct)));
    }
  }

  function refreshIcon() {
    if (!play) {
      return;
    }
    var use = play.querySelector("use");
    if (use) {
      use.setAttribute("href", video.paused ? "#i-play" : "#i-pause");
    }
    play.setAttribute("aria-label", video.paused ? "Play" : "Pause");
    if (big) {
      big.hidden = !video.paused;
    }
  }

  var error = player.querySelector('[data-playback-error]');
  var quality = player.querySelector('[data-quality]');
  var original = video.src;
  var tag = player.querySelector('.player__tag');
  var originalTag = tag.textContent;
  var resume = null;

  function playbackError() {
    error.hidden = false;
  }

  function playVideo() {
    video.play().catch(function (err) {
      if (err.name !== 'AbortError') playbackError();
    });
  }

  async function refreshQualities() {
    var pending = quality.querySelector('option:disabled');
    try {
      var response = await fetch(quality.dataset.encoding);
      if (!response.ok) throw new Error('Clip unavailable');
      var status = await response.json();
      status.qualities.forEach(function (height) {
        if (!quality.querySelector('option[value="' + height + '"]')) {
          quality.add(new Option(height + 'p', height), pending);
        }
      });
      if (status.encoding) {
        setTimeout(refreshQualities, 5000);
        return;
      }
      pending.remove();
      if (quality.options.length === 1) quality.hidden = true;
    } catch {
      pending.textContent = 'Reload to check';
    }
  }

  if (quality) {
    if (quality.dataset.encoding) setTimeout(refreshQualities, 2000);
    quality.addEventListener('change', function () {
      if (!resume) resume = { time: video.currentTime, playing: !video.paused };
      error.hidden = true;
      tag.textContent = quality.value ? quality.value + 'p · H.264' : originalTag;
      video.src = quality.value ? original + '?quality=' + quality.value : original;
    });
    video.addEventListener('loadedmetadata', function () {
      if (!resume) return;
      video.currentTime = Math.min(resume.time, video.duration);
      if (resume.playing) playVideo();
      resume = null;
    });
  }
  video.addEventListener('error', playbackError);
  video.addEventListener('playing', function () { error.hidden = true; });
  if (video.error) playbackError();

  function toggle() {
    if (video.paused) {
      playVideo();
    } else {
      video.pause();
    }
  }

  if (play) {
    play.addEventListener("click", toggle);
  }
  if (big) {
    big.addEventListener("click", toggle);
  }

  var VOLUME_KEY = "clipvault:volume";
  var lastVolume = 1;

  function storedVolume() {
    try {
      var raw = window.localStorage.getItem(VOLUME_KEY);
      var value = raw === null ? NaN : parseFloat(raw);
      return isFinite(value) ? value : null;
    } catch (err) {
      return null;
    }
  }

  function storeVolume(value) {
    try {
      window.localStorage.setItem(VOLUME_KEY, String(value));
    } catch (err) {}
  }

  function refreshVolume() {
    var silent = video.muted || video.volume === 0;
    if (range) {
      range.value = String(Math.round(video.volume * 100));
      range.style.setProperty("--vol", Math.round(video.volume * 100) + "%");
    }
    if (volume) {
      var use = volume.querySelector("use");
      if (use) {
        use.setAttribute("href", silent ? "#i-x" : "#i-volume");
      }
      volume.setAttribute("aria-label", silent ? "Unmute" : "Mute");
    }
  }

  function applyVolume(value) {
    video.volume = Math.min(1, Math.max(0, value));
    video.muted = video.volume === 0;
    if (video.volume > 0) {
      lastVolume = video.volume;
    }
    refreshVolume();
  }

  var initialVolume = storedVolume();
  if (initialVolume !== null) {
    applyVolume(initialVolume);
  }

  if (volume) {
    volume.addEventListener("click", function () {
      if (video.muted || video.volume === 0) {
        applyVolume(lastVolume || 1);
      } else {
        lastVolume = video.volume;
        video.muted = true;
        refreshVolume();
      }
    });
  }

  if (range) {
    range.addEventListener("input", function () {
      applyVolume(parseFloat(range.value) / 100);
      storeVolume(video.volume);
    });
  }

  function seekTo(event) {
    if (!scrub || !isFinite(video.duration) || video.duration <= 0) {
      return;
    }
    var box = scrub.getBoundingClientRect();
    var ratio = Math.min(1, Math.max(0, (event.clientX - box.left) / box.width));
    video.currentTime = ratio * video.duration;
    refreshTime();
  }

  if (scrub) {
    var dragging = false;
    scrub.addEventListener("pointerdown", function (event) {
      dragging = true;
      scrub.setPointerCapture(event.pointerId);
      seekTo(event);
    });
    scrub.addEventListener("pointermove", function (event) {
      if (dragging) {
        seekTo(event);
      }
    });
    scrub.addEventListener("pointerup", function (event) {
      dragging = false;
      if (scrub.hasPointerCapture(event.pointerId)) {
        scrub.releasePointerCapture(event.pointerId);
      }
    });
    scrub.addEventListener("keydown", function (event) {
      var step = 5;
      if (event.key === "ArrowLeft") {
        video.currentTime = Math.max(0, video.currentTime - step);
      } else if (event.key === "ArrowRight") {
        video.currentTime = Math.min(video.duration || 0, video.currentTime + step);
      } else if (event.key === "Home") {
        video.currentTime = 0;
      } else if (event.key === "End") {
        video.currentTime = video.duration || 0;
      } else {
        return;
      }
      event.preventDefault();
      refreshTime();
    });
  }

  if (fullscreen) {
    fullscreen.addEventListener("click", function () {
      if (document.fullscreenElement) {
        document.exitFullscreen();
      } else if (player.requestFullscreen) {
        player.requestFullscreen();
      } else if (video.webkitEnterFullscreen) {
        video.webkitEnterFullscreen();
      }
    });
  }

  var trim = document.querySelector('[data-trim]');
  if (trim) {
    var start = trim.elements.namedItem('start');
    var end = trim.elements.namedItem('end');
    var preview = trim.querySelector('[data-preview]');
    var previewEnd = null;

    function updateSelection() {
      previewEnd = null;
      var seconds = Math.round((end.valueAsNumber - start.valueAsNumber) * 1000) / 1000;
      var valid = seconds >= 0.1 && seconds <= 300;
      var message = valid ? '' : 'Select between 0.1 and 300 seconds.';
      end.setCustomValidity(message);
      trim.querySelector('[data-selection]').textContent = message || Number(seconds.toFixed(3)) + ' s';
      preview.disabled = !valid;
    }

    trim.querySelectorAll('[data-mark]').forEach(function (button) {
      button.addEventListener('click', function () {
        var field = trim.elements.namedItem(button.dataset.mark);
        field.value = Math.min(video.currentTime, Number(field.max)).toFixed(3);
        updateSelection();
      });
    });
    trim.addEventListener('input', updateSelection);
    preview.addEventListener('click', function () {
      if (!trim.reportValidity()) return;
      video.currentTime = start.valueAsNumber;
      previewEnd = end.valueAsNumber;
      player.scrollIntoView({ block: 'nearest' });
      playVideo();
    });
    video.addEventListener('timeupdate', function () {
      if (previewEnd !== null && video.currentTime >= previewEnd) video.pause();
    });
    video.addEventListener('pause', function () { previewEnd = null; });
    updateSelection();
  }

  video.addEventListener("timeupdate", refreshTime);
  video.addEventListener("loadedmetadata", refreshTime);
  video.addEventListener("play", refreshIcon);
  video.addEventListener("pause", refreshIcon);
  video.addEventListener("ended", refreshIcon);
  video.addEventListener("click", toggle);
  video.addEventListener("volumechange", refreshVolume);

  refreshIcon();
  refreshTime();
  refreshVolume();
})();
