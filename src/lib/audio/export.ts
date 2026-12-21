import { encodeWav } from "@/lib/audio/wav";
import { downloadBlob } from "@/lib/files/download";

export function exportBufferAsWav(buffer: AudioBuffer, filename: string): void {
  downloadBlob(encodeWav(buffer, 16), filename);
}
