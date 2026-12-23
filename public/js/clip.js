// Compone el clip vertical 720x1280 a partir del lienzo 3D y lo graba con su música.
const W = 720, H = 1280;
export const clipSupported = () => typeof MediaRecorder !== 'undefined' && !!HTMLCanvasElement.prototype.captureStream;
const TYPES = ['video/mp4;codecs=avc1.4D401F,mp4a.40.2', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'];

export class ClipRecorder {
  constructor(audioStream) {
    this.cv = document.createElement('canvas'); this.cv.width = W; this.cv.height = H;
    this.x = this.cv.getContext('2d', { alpha: false });
    const type = TYPES.find((t) => MediaRecorder.isTypeSupported(t)) || '';
    const stream = this.cv.captureStream(30);
    for (const tr of audioStream?.getAudioTracks() || []) stream.addTrack(tr.clone());
    this.stream = stream;
    this.rec = new MediaRecorder(stream, { ...(type && { mimeType: type }), videoBitsPerSecond: 7e6, audioBitsPerSecond: 128000 });
    this.parts = [];
    this.rec.ondataavailable = (e) => e.data.size && this.parts.push(e.data);
    this.done = new Promise((ok) => {
      this.rec.onerror = () => { this.#free(); ok(null); };
      this.rec.onstop = () => {
        this.#free();
        const t = (this.rec.mimeType || type || 'video/webm').split(';')[0], ext = t.includes('mp4') ? 'mp4' : 'webm';
        ok(this.cancelled || !this.parts.length ? null : new File(this.parts, `neon-rush.${ext}`, { type: t }));
      };
    });
    this.rec.start(500);
  }
  #free() { this.stream.getTracks().forEach((t) => t.stop()); }
  cancel() { this.cancelled = true; this.stop(); }
  stop() { if (this.rec.state !== 'inactive') this.rec.stop(); }

  draw(gl, h) {
    const x = this.x, k = Math.max(W / gl.width, H / gl.height), sw = W / k, sh = H / k;
    x.drawImage(gl, (gl.width - sw) / 2, (gl.height - sh) / 2, sw, sh, 0, 0, W, H);
    const text = (s, px, y, size, color, align = 'center', font = '800 $px "Saira", sans-serif') => {
      x.font = font.replace('$', size); x.textAlign = align; x.fillStyle = color; x.fillText(s, px, y);
    };
    const neon = '400 $px "Tilt Neon", sans-serif', num = (n) => n.toLocaleString('es-ES');
    x.shadowColor = 'rgba(5,2,13,.9)'; x.shadowBlur = 18;
    if (h.end == null) {
      text('NEON', W / 2 - 8, 92, 46, '#ff5c8a', 'right', neon); text('RUSH', W / 2 + 8, 92, 46, '#63dcff', 'left', neon);
      text(num(h.score), W / 2, 230, 118, '#fff');
      if (h.mult > 1) text('x' + h.mult, W / 2, 300, 56, '#f4ff3a');
      if (h.pop && h.pop.age < 700) { x.globalAlpha = 1 - h.pop.age / 700; text(h.pop.text, W / 2, 420 - h.pop.age * 0.05, 60, h.pop.color); x.globalAlpha = 1; }
      x.shadowBlur = 0; x.fillStyle = 'rgba(255,255,255,.22)'; x.fillRect(60, 1196, 600, 10); x.fillStyle = '#f4ff3a'; x.fillRect(60, 1196, 600 * h.progress, 10);
    } else {
      x.shadowBlur = 0; x.fillStyle = `rgba(5,2,13,${0.72 * Math.min(1, h.end * 5)})`; x.fillRect(0, 0, W, H);
      text('NEON', W / 2, 270, 130, '#ff5c8a', 'center', neon); text('RUSH', W / 2, 390, 130, '#63dcff', 'center', neon);
      text(num(h.score), W / 2, 640, 150, '#fff'); text(h.name, W / 2, 705, 44, '#d9cfff');
      x.fillStyle = '#f4ff3a'; x.beginPath(); x.moveTo(70, 800); x.lineTo(670, 800); x.lineTo(650, 1000); x.lineTo(50, 1000); x.fill();
      text('¿Puedes superar', W / 2, 885, 66, '#0a0418'); text('mi récord?', W / 2, 960, 66, '#0a0418');
      text(h.host, W / 2, 1090, 38, '#fff');
    }
    x.shadowBlur = 0;
  }
}
