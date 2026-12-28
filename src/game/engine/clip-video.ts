/** Records the replay off the canvas, where the browser can. Nothing is uploaded. */
export class ClipVideo {
  private recorder: MediaRecorder | null = null;
  private result: Promise<Blob> | null = null;
  private startedAt = 0;
  private seconds = 0;

  start(canvas: HTMLCanvasElement): void {
    this.clear();
    if (typeof MediaRecorder === 'undefined' || !canvas.captureStream) return;
    const type = ['video/webm;codecs=vp9', 'video/webm', 'video/mp4'].find((t) => MediaRecorder.isTypeSupported(t));
    if (!type) return;
    try {
      const stream = canvas.captureStream(30);
      const recorder = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: 6_000_000 });
      const parts: Blob[] = [];
      this.result = new Promise((done) => {
        recorder.ondataavailable = (e) => parts.push(e.data);
        recorder.onstop = () => {
          stream.getTracks().forEach((t) => t.stop());
          done(new Blob(parts, { type: recorder.mimeType }));
        };
      });
      recorder.start();
      this.recorder = recorder;
      this.startedAt = performance.now();
    } catch {
      this.clear();
    }
  }

  stop(): void {
    if (!this.recorder || this.recorder.state === 'inactive') return;
    this.seconds = (performance.now() - this.startedAt) / 1000;
    this.recorder.stop();
  }

  /** Long enough to be worth keeping. */
  get ready(): boolean {
    return !!this.result && this.seconds > 2;
  }

  async save(): Promise<void> {
    if (!this.result) return;
    const blob = await this.result;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `strike1000-best-play.${blob.type.includes('mp4') ? 'mp4' : 'webm'}`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
  }

  clear(): void {
    this.stop();
    this.recorder = null;
    this.result = null;
    this.seconds = 0;
  }
}
