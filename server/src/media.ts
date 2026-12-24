import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);
const LIMITS = { timeout: 60_000, killSignal: "SIGKILL", maxBuffer: 1024 * 1024 } as const;
// Accept local containers, not playlists that can open other files or URLs.
const INPUT_FLAGS = [
  "-protocol_whitelist", "file",
  "-format_whitelist", "mov,mp4,m4a,3gp,3g2,mj2,matroska,webm",
  "-threads", "2", "-max_pixels", "33554432",
];

export interface ProbeResult {
  duration_s: number;
  width: number;
  height: number;
  fps: number;
  codec: string;
  bitrate_kbps: number;
}

interface FfprobeStream {
  codec_name?: string;
  width?: number;
  height?: number;
  avg_frame_rate?: string;
  nb_read_frames?: string;
  side_data_list?: { rotation?: number }[];
}

export async function probe(filePath: string): Promise<ProbeResult> {
  const { stdout } = await run("ffprobe", [
    "-v", "error", ...INPUT_FLAGS,
    "-select_streams", "V:0", "-read_intervals", "%+#8", "-count_frames",
    "-show_entries", "stream=codec_name,width,height,avg_frame_rate,nb_read_frames:stream_side_data=rotation:format=duration,bit_rate",
    "-of", "json", "-i", filePath,
  ], LIMITS);
  const data = JSON.parse(stdout) as {
    streams?: FfprobeStream[];
    format?: { duration?: string; bit_rate?: string };
  };
  const video = data.streams?.[0];
  if (!video?.width || !video.height || !video.codec_name || !(Number(video.nb_read_frames) > 0)) {
    throw new Error("No usable video stream");
  }
  const rotated = video.side_data_list?.some(({ rotation = 0 }) => Math.abs(rotation) % 180 === 90);
  const [num = 0, den = 1] = (video.avg_frame_rate ?? "0/1").split("/").map(Number);

  return {
    duration_s: Number(data.format?.duration) || 0,
    width: rotated ? video.height : video.width,
    height: rotated ? video.width : video.height,
    fps: den ? Math.round((num / den) * 100) / 100 : 0,
    codec: video.codec_name,
    bitrate_kbps: Math.round((Number(data.format?.bit_rate) || 0) / 1000),
  };
}

export async function encodeFile(
  input: string,
  output: string,
  options: {
    beforeInput?: string[];
    flags: string[];
    timeout?: number;
    publish?: (temp: string, output: string) => void;
  },
): Promise<void> {
  const { beforeInput = [], flags, timeout = LIMITS.timeout, publish = fs.linkSync } = options;
  const temp = path.join(path.dirname(output), `.incoming-${randomUUID()}${path.extname(output)}`);
  try {
    await run("ffmpeg", [
      "-v", "error", "-nostdin", "-n", "-abort_on", "empty_output_stream", "-filter_threads", "2",
      ...INPUT_FLAGS, ...beforeInput, "-i", input,
      "-map", "0:V:0", "-threads:v", "2", ...flags, temp,
    ], { ...LIMITS, timeout });
    // A same-directory hard link publishes atomically without replacing a racing writer.
    publish(temp, output);
  } finally {
    fs.rmSync(temp, { force: true });
  }
}

export async function extractThumbnail(filePath: string, outPath: string, atSeconds = 1): Promise<void> {
  await encodeFile(filePath, outPath, {
    beforeInput: ["-ss", String(atSeconds)],
    flags: ["-frames:v", "1", "-vf", "scale=640:-2", "-q:v", "4"],
  });
}
