(function () {
  "use strict";

  const form = document.getElementById("upload-form");
  const queue = document.getElementById("queue");
  const queueError = document.getElementById("queue-error");
  const uploadError = document.getElementById("upload-error");
  const transfer = document.getElementById("transfer");
  const progress = document.getElementById("transfer-progress");
  const percent = transfer.querySelector(".num");
  const cancel = document.getElementById("cancel-upload");
  const file = form.elements.namedItem("file");
  const tags = form.elements.namedItem("tags");
  const template = document.getElementById("job-template");
  const controls = form.querySelectorAll("input, textarea, button:not([data-copy], #cancel-upload)");
  const empty = document.getElementById("queue-empty");
  let previous = [];
  let selected = new URLSearchParams(location.search).get("job");
  let timer;
  let refreshing = false;
  let sending = false;

  function message(element, text) {
    element.textContent = text;
    element.hidden = !text;
  }

  function row(job) {
    const item = template.content.firstElementChild.cloneNode(true);
    item.dataset.job = job.id;
    item.dataset.state = job.state;
    item.querySelector(".qitem__name").textContent = job.filename;
    item.querySelector(".badge").textContent = job.state;
    item.querySelector(".qitem__meta").textContent = job.detail + (job.visibility === "members" ? " · Members only" : "");
    const bar = item.querySelector(".progress");
    bar.hidden = job.state !== "running" || !job.pct;
    bar.setAttribute("aria-valuenow", job.pct);
    bar.firstElementChild.style.width = job.pct + "%";
    const actions = item.querySelector(".row-actions");
    if (job.state === "done" && job.slug) {
      const slug = encodeURIComponent(job.slug);
      actions.querySelector("a").href = "/watch/" + slug;
      const copy = actions.querySelector("button");
      copy.dataset.copy = queue.dataset.baseUrl + "/c/" + slug;
      copy.hidden = false;
    } else {
      actions.remove();
    }
    return item;
  }

  function showJobs(jobs) {
    document.getElementById("queue-count").textContent = jobs.length;
    empty.hidden = jobs.length > 0;
    // Leave unchanged rows in place to preserve keyboard focus and copy feedback.
    const snapshots = jobs.map((job) => JSON.stringify(job));
    jobs.forEach((job, index) => {
      if (snapshots[index] === previous[index]) return;
      const current = queue.children[index];
      if (current) current.replaceWith(row(job));
      else queue.append(row(job));
    });
    while (queue.children.length > jobs.length) queue.lastElementChild.remove();
    previous = snapshots;
  }

  async function refresh() {
    clearTimeout(timer);
    if (refreshing) return;
    refreshing = true;
    const jobId = selected;
    try {
      const url = jobId ? "/api/jobs?job=" + encodeURIComponent(jobId) : "/api/jobs";
      const response = await fetch(url, { cache: "no-store" });
      if (response.redirected || response.status === 401) {
        showJobs([]);
        message(queueError, "Sign in again to check your uploads.");
        return;
      }
      if (!response.ok) throw new Error("Queue unavailable");
      const jobs = await response.json();
      if (selected !== jobId) return;
      const missing = jobId && !jobs.some((job) => job.id === jobId);
      message(queueError, missing ? "This job is no longer available." : "");
      showJobs(jobs);
      if (jobs.some((job) => job.state === "queued" || job.state === "running")) {
        timer = setTimeout(refresh, 1500);
      }
    } catch {
      message(queueError, "Could not refresh the queue. Retrying…");
      timer = setTimeout(refresh, 5000);
    } finally {
      refreshing = false;
      if (selected !== jobId) refresh();
    }
  }

  form.classList.add("enhanced");
  queue.querySelectorAll("[data-copy]").forEach((button) => { button.hidden = false; });
  if (!window.fetch) return;
  if (selected || queue.querySelector('[data-state="running"], [data-state="queued"]')) refresh();
  if (!window.XMLHttpRequest || !window.FormData || !("upload" in new XMLHttpRequest())) return;

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    if (sending) return;
    const video = file.files[0];
    if (!video?.size) return message(uploadError, "Choose a non-empty video file.");
    if (!/\.(mp4|mov|mkv|webm)$/i.test(video.name)) return message(uploadError, "Choose an MP4, MKV, MOV or WebM file.");
    if (video.size > Number(form.dataset.limit)) return message(uploadError, `File too large. The limit is ${form.dataset.limitLabel}.`);
    if (!form.elements.namedItem("title").value.trim()) return message(uploadError, "Enter a clip title.");

    const data = new FormData(form);
    const xhr = new XMLHttpRequest();
    xhr.open("POST", form.action);
    xhr.setRequestHeader("Accept", "application/json");
    xhr.responseType = "json";
    sending = true;
    controls.forEach((control) => { control.disabled = true; });
    message(uploadError, "");
    transfer.hidden = cancel.hidden = false;
    progress.removeAttribute("value");
    percent.textContent = "";
    cancel.onclick = () => xhr.abort();
    xhr.upload.onprogress = (event) => {
      if (!event.lengthComputable || !event.total) return;
      progress.value = Math.floor(event.loaded * 100 / event.total);
      percent.textContent = progress.value + "%";
    };
    xhr.upload.onload = () => {
      cancel.hidden = true;
      percent.textContent = "Waiting for confirmation…";
    };
    xhr.onabort = () => message(uploadError, "Upload cancelled.");
    xhr.onerror = () => message(uploadError, "Connection lost. Check the queue before retrying.");
    xhr.onload = () => {
      if (xhr.response?.jobId) {
        selected = xhr.response.jobId;
        history.replaceState(null, "", "/upload?job=" + encodeURIComponent(selected));
      }
      if (xhr.status === 202 && xhr.response?.jobId) {
        form.reset();
        file.dispatchEvent(new Event("change"));
        tags.dispatchEvent(new Event("input"));
        return;
      }
      let detail = xhr.response?.error;
      if (xhr.status === 200) detail = "Sign in again before uploading.";
      if (xhr.status === 429) detail = "Too many uploads. Please wait a minute and try again.";
      if (xhr.status === 413 && !detail) detail = "File too large. Check the upload limit.";
      message(uploadError, detail || "Upload failed. Please try again.");
    };
    xhr.onloadend = () => {
      sending = false;
      controls.forEach((control) => { control.disabled = false; });
      transfer.hidden = cancel.hidden = true;
      cancel.onclick = null;
      refresh();
    };
    xhr.send(data);
  });
})();
