// Small 2D drawing kit shared by the canvas charts: lines, boxes, dots and text on one context.
export const kit = (ctx: CanvasRenderingContext2D) => ({
    seg: (x1: number, y1: number, x2: number, y2: number, color: string | CanvasGradient, dash: number[] = [], alpha = 1, width = 1) => {
        ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2);
        ctx.strokeStyle = color; ctx.lineWidth = width; ctx.globalAlpha = alpha; ctx.setLineDash(dash); ctx.stroke();
        ctx.globalAlpha = 1; ctx.setLineDash([]);
    },
    box: (x: number, y: number, w: number, h: number, r: number, fill: string, stroke?: string, lw = 1) => {
        ctx.beginPath(); ctx.roundRect(x, y, w, h, r); ctx.fillStyle = fill; ctx.fill();
        if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = lw; ctx.stroke(); }
    },
    dot: (x: number, y: number, r: number, fill: string, stroke?: string, lw = 1) => {
        ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fillStyle = fill; ctx.fill();
        if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = lw; ctx.stroke(); }
    },
    text: (s: string, x: number, y: number, font: string, color: string, align: CanvasTextAlign = 'left') => {
        ctx.font = font; ctx.fillStyle = color; ctx.textAlign = align; ctx.fillText(s, x, y);
    },
    width: (s: string, font: string) => { ctx.font = font; return ctx.measureText(s).width; },
});
