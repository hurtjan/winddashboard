/**
 * Export im Browser: GeoJSON (WGS84, RFC 7946), Shapefile (EPSG:31287) als
 * ZIP, Download-Hilfe. Ohne Zusatzbibliotheken: Shapefile und ZIP sind
 * einfache Binärformate.
 */
import { LAMBERT_PRJ, toLonLat } from '../core/grid';

export type Attr = Record<string, string | number | boolean | null>;
export interface PolyFeature {
	/** Polygone in EPSG:31287: je Polygon Außenring + Löcher */
	polys: [number, number][][][];
	attrs: Attr;
}
export interface PointFeature {
	x: number;
	y: number;
	attrs: Attr;
}

function signedArea(r: [number, number][]) {
	let a = 0;
	for (let i = 0, j = r.length - 1; i < r.length; j = i++) a += (r[j][0] - r[i][0]) * (r[j][1] + r[i][1]);
	return a / 2;
}
/** Ring so ausrichten, dass `ccw` gilt (x nach Osten, y nach Norden). */
function orient(r: [number, number][], ccw: boolean): [number, number][] {
	// signedArea > 0 bedeutet gegen den Uhrzeigersinn bei y nach oben
	const isCcw = signedArea(r) > 0;
	return isCcw === ccw ? r : [...r].reverse();
}

export function polygonsToGeoJSON(features: PolyFeature[]): GeoJSON.FeatureCollection {
	return {
		type: 'FeatureCollection',
		features: features.map((f) => ({
			type: 'Feature',
			properties: f.attrs,
			geometry: {
				type: 'MultiPolygon',
				coordinates: f.polys.map((p) =>
					p.map((ring, i) => orient(ring, i === 0).map(([x, y]) => toLonLat(x, y).map((v) => Math.round(v * 1e7) / 1e7)))
				)
			}
		}))
	};
}

export function pointsToGeoJSON(features: PointFeature[]): GeoJSON.FeatureCollection {
	return {
		type: 'FeatureCollection',
		features: features.map((f) => ({
			type: 'Feature',
			properties: f.attrs,
			geometry: { type: 'Point', coordinates: toLonLat(f.x, f.y).map((v) => Math.round(v * 1e7) / 1e7) }
		}))
	};
}

// --- Shapefile --------------------------------------------------------------

class Buf {
	private chunks: Uint8Array[] = [];
	len = 0;
	private cur = new DataView(new ArrayBuffer(1 << 16));
	private pos = 0;
	private flush() {
		if (this.pos) this.chunks.push(new Uint8Array(this.cur.buffer.slice(0, this.pos)));
		this.cur = new DataView(new ArrayBuffer(1 << 16));
		this.pos = 0;
	}
	private room(n: number) {
		if (this.pos + n > this.cur.byteLength) this.flush();
	}
	i32be(v: number) {
		this.room(4);
		this.cur.setInt32(this.pos, v, false);
		this.pos += 4;
		this.len += 4;
	}
	i32le(v: number) {
		this.room(4);
		this.cur.setInt32(this.pos, v, true);
		this.pos += 4;
		this.len += 4;
	}
	i16le(v: number) {
		this.room(2);
		this.cur.setInt16(this.pos, v, true);
		this.pos += 2;
		this.len += 2;
	}
	u8(v: number) {
		this.room(1);
		this.cur.setUint8(this.pos, v);
		this.pos += 1;
		this.len += 1;
	}
	f64le(v: number) {
		this.room(8);
		this.cur.setFloat64(this.pos, v, true);
		this.pos += 8;
		this.len += 8;
	}
	bytes(b: Uint8Array) {
		this.flush();
		this.chunks.push(b);
		this.len += b.length;
	}
	out(): Uint8Array {
		this.flush();
		const o = new Uint8Array(this.len);
		let p = 0;
		for (const c of this.chunks) {
			o.set(c, p);
			p += c.length;
		}
		return o;
	}
}

type Geom = { kind: 5; parts: [number, number][][] } | { kind: 1; x: number; y: number };

function writeShp(geoms: Geom[], type: 1 | 5): { shp: Uint8Array; shx: Uint8Array } {
	let xmin = Infinity, ymin = Infinity, xmax = -Infinity, ymax = -Infinity;
	const ext = (x: number, y: number) => {
		if (x < xmin) xmin = x;
		if (y < ymin) ymin = y;
		if (x > xmax) xmax = x;
		if (y > ymax) ymax = y;
	};
	const recs: Uint8Array[] = [];
	for (let i = 0; i < geoms.length; i++) {
		const g = geoms[i];
		const b = new Buf();
		b.i32be(i + 1);
		if (g.kind === 1) {
			b.i32be(10); // 20 Byte Inhalt in 16-bit-Wörtern
			b.i32le(1);
			b.f64le(g.x);
			b.f64le(g.y);
			ext(g.x, g.y);
		} else {
			const pts = g.parts.flat();
			let gx0 = Infinity, gy0 = Infinity, gx1 = -Infinity, gy1 = -Infinity;
			for (const [x, y] of pts) {
				gx0 = Math.min(gx0, x);
				gy0 = Math.min(gy0, y);
				gx1 = Math.max(gx1, x);
				gy1 = Math.max(gy1, y);
				ext(x, y);
			}
			const contentBytes = 4 + 32 + 4 + 4 + 4 * g.parts.length + 16 * pts.length;
			b.i32be(contentBytes / 2);
			b.i32le(5);
			b.f64le(gx0);
			b.f64le(gy0);
			b.f64le(gx1);
			b.f64le(gy1);
			b.i32le(g.parts.length);
			b.i32le(pts.length);
			let start = 0;
			for (const p of g.parts) {
				b.i32le(start);
				start += p.length;
			}
			for (const [x, y] of pts) {
				b.f64le(x);
				b.f64le(y);
			}
		}
		recs.push(b.out());
	}
	const header = (fileBytes: number) => {
		const h = new Buf();
		h.i32be(9994);
		for (let i = 0; i < 5; i++) h.i32be(0);
		h.i32be(fileBytes / 2);
		h.i32le(1000);
		h.i32le(type);
		for (const v of [xmin, ymin, xmax, ymax, 0, 0, 0, 0]) h.f64le(Number.isFinite(v) ? v : 0);
		return h.out();
	};
	const shpLen = 100 + recs.reduce((s, r) => s + r.length, 0);
	const shp = new Buf();
	shp.bytes(header(shpLen));
	const shx = new Buf();
	shx.bytes(header(100 + 8 * recs.length));
	let off = 100;
	for (const r of recs) {
		shp.bytes(r);
		shx.i32be(off / 2);
		shx.i32be((r.length - 8) / 2);
		off += r.length;
	}
	return { shp: shp.out(), shx: shx.out() };
}

function writeDbf(rows: Attr[]): Uint8Array {
	const keys = rows.length ? Object.keys(rows[0]) : ['id'];
	const enc = new TextEncoder();
	const fields = keys.map((k) => {
		const vals = rows.map((r) => r[k]);
		const numeric = vals.every((v) => typeof v === 'number' || v === null);
		const name = k.slice(0, 10);
		if (numeric) return { k, name, type: 'N', len: 18, dec: vals.some((v) => typeof v === 'number' && !Number.isInteger(v)) ? 3 : 0 };
		const len = Math.min(254, Math.max(1, ...vals.map((v) => enc.encode(String(v ?? '')).length)));
		return { k, name, type: 'C', len, dec: 0 };
	});
	const recLen = 1 + fields.reduce((s, f) => s + f.len, 0);
	const hdrLen = 32 + 32 * fields.length + 1;
	const b = new Buf();
	const now = new Date();
	b.u8(3);
	b.u8(now.getFullYear() - 1900);
	b.u8(now.getMonth() + 1);
	b.u8(now.getDate());
	b.i32le(rows.length);
	b.i16le(hdrLen);
	b.i16le(recLen);
	for (let i = 0; i < 17; i++) b.u8(0);
	b.u8(0x57); // Sprachtreiber: ANSI; Kodierung steht in der .cpg
	b.u8(0);
	b.u8(0);
	for (const f of fields) {
		const nm = enc.encode(f.name);
		for (let i = 0; i < 11; i++) b.u8(i < nm.length ? nm[i] : 0);
		b.u8(f.type.charCodeAt(0));
		b.i32le(0);
		b.u8(f.len);
		b.u8(f.dec);
		for (let i = 0; i < 14; i++) b.u8(0);
	}
	b.u8(0x0d);
	for (const r of rows) {
		b.u8(0x20);
		for (const f of fields) {
			const v = r[f.k];
			let s: string;
			if (f.type === 'N') s = v === null || v === undefined ? '' : Number(v).toFixed(f.dec);
			else s = String(v ?? '');
			let bytes = enc.encode(s);
			if (bytes.length > f.len) bytes = bytes.slice(0, f.len);
			const pad = f.len - bytes.length;
			if (f.type === 'N') {
				for (let i = 0; i < pad; i++) b.u8(0x20);
				b.bytes(bytes);
			} else {
				b.bytes(bytes);
				for (let i = 0; i < pad; i++) b.u8(0x20);
			}
		}
	}
	b.u8(0x1a);
	return b.out();
}

/** Dateien eines Shapefiles (EPSG:31287). Polygone: Außenring im Uhrzeigersinn. */
export function shapefilePolygons(name: string, features: PolyFeature[]): Record<string, Uint8Array> {
	const geoms: Geom[] = features.map((f) => ({
		kind: 5,
		parts: f.polys.flatMap((p) => p.map((ring, i) => orient(ring, i !== 0)))
	}));
	const { shp, shx } = writeShp(geoms, 5);
	return files(name, shp, shx, writeDbf(features.map((f) => f.attrs)));
}

export function shapefilePoints(name: string, features: PointFeature[]): Record<string, Uint8Array> {
	const { shp, shx } = writeShp(features.map((f) => ({ kind: 1, x: f.x, y: f.y })), 1);
	return files(name, shp, shx, writeDbf(features.map((f) => f.attrs)));
}

function files(name: string, shp: Uint8Array, shx: Uint8Array, dbf: Uint8Array) {
	const enc = new TextEncoder();
	return {
		[`${name}.shp`]: shp,
		[`${name}.shx`]: shx,
		[`${name}.dbf`]: dbf,
		[`${name}.prj`]: enc.encode(LAMBERT_PRJ),
		[`${name}.cpg`]: enc.encode('UTF-8')
	};
}

// --- ZIP (ohne Kompression) -----------------------------------------------

const CRC = (() => {
	const t = new Uint32Array(256);
	for (let n = 0; n < 256; n++) {
		let c = n;
		for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
		t[n] = c >>> 0;
	}
	return t;
})();
function crc32(b: Uint8Array) {
	let c = 0xffffffff;
	for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 0xff] ^ (c >>> 8);
	return (c ^ 0xffffffff) >>> 0;
}

export function zip(entries: Record<string, Uint8Array>): Blob {
	const enc = new TextEncoder();
	const local: Uint8Array[] = [];
	const central: Uint8Array[] = [];
	let offset = 0;
	for (const [name, data] of Object.entries(entries)) {
		const nm = enc.encode(name);
		const crc = crc32(data);
		const lh = new DataView(new ArrayBuffer(30));
		lh.setUint32(0, 0x04034b50, true);
		lh.setUint16(4, 20, true);
		lh.setUint16(6, 0x0800, true); // UTF-8-Namen
		lh.setUint16(8, 0, true);
		lh.setUint32(14, crc, true);
		lh.setUint32(18, data.length, true);
		lh.setUint32(22, data.length, true);
		lh.setUint16(26, nm.length, true);
		local.push(new Uint8Array(lh.buffer), nm, data);
		const ch = new DataView(new ArrayBuffer(46));
		ch.setUint32(0, 0x02014b50, true);
		ch.setUint16(4, 20, true);
		ch.setUint16(6, 20, true);
		ch.setUint16(8, 0x0800, true);
		ch.setUint32(16, crc, true);
		ch.setUint32(20, data.length, true);
		ch.setUint32(24, data.length, true);
		ch.setUint16(28, nm.length, true);
		ch.setUint32(42, offset, true);
		central.push(new Uint8Array(ch.buffer), nm);
		offset += 30 + nm.length + data.length;
	}
	const cdSize = central.reduce((s, c) => s + c.length, 0);
	const end = new DataView(new ArrayBuffer(22));
	end.setUint32(0, 0x06054b50, true);
	const n = Object.keys(entries).length;
	end.setUint16(8, n, true);
	end.setUint16(10, n, true);
	end.setUint32(12, cdSize, true);
	end.setUint32(16, offset, true);
	return new Blob([...local, ...central, new Uint8Array(end.buffer)] as BlobPart[], { type: 'application/zip' });
}

export function download(blob: Blob, filename: string) {
	const a = document.createElement('a');
	a.href = URL.createObjectURL(blob);
	a.download = filename;
	document.body.appendChild(a);
	a.click();
	a.remove();
	setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

export function jsonBlob(obj: unknown): Blob {
	return new Blob([JSON.stringify(obj, null, 1)], { type: 'application/json' });
}

/**
 * Einseitiges PDF mit einem JPEG-Bild (A4 quer oder hoch, Bild eingepasst).
 * Kein Text im PDF selbst: Legende und Angaben sind ins Bild gezeichnet.
 */
export function pdfFromJpeg(jpeg: Uint8Array, w: number, h: number): Blob {
	const landscape = w >= h;
	const pw = landscape ? 842 : 595;
	const ph = landscape ? 595 : 842;
	const m = 20;
	const s = Math.min((pw - 2 * m) / w, (ph - 2 * m) / h);
	const dw = w * s;
	const dh = h * s;
	const dx = (pw - dw) / 2;
	const dy = (ph - dh) / 2;
	const enc = new TextEncoder();
	const parts: (Uint8Array | string)[] = [];
	const offsets: number[] = [];
	let len = 0;
	const push = (p: Uint8Array | string) => {
		parts.push(p);
		len += typeof p === 'string' ? enc.encode(p).length : p.length;
	};
	const obj = (n: number, body: string) => {
		offsets[n] = len;
		push(`${n} 0 obj\n${body}\nendobj\n`);
	};
	push('%PDF-1.4\n');
	obj(1, '<< /Type /Catalog /Pages 2 0 R >>');
	obj(2, '<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
	obj(3, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pw} ${ph}] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>`);
	offsets[4] = len;
	push(`4 0 obj\n<< /Type /XObject /Subtype /Image /Width ${w} /Height ${h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n`);
	push(jpeg);
	push('\nendstream\nendobj\n');
	const content = `q ${dw.toFixed(2)} 0 0 ${dh.toFixed(2)} ${dx.toFixed(2)} ${dy.toFixed(2)} cm /Im0 Do Q`;
	obj(5, `<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
	const xref = len;
	let x = 'xref\n0 6\n0000000000 65535 f \n';
	for (let i = 1; i <= 5; i++) x += String(offsets[i]).padStart(10, '0') + ' 00000 n \n';
	push(x);
	push(`trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
	return new Blob(parts.map((p) => (typeof p === 'string' ? enc.encode(p) : p)) as BlobPart[], { type: 'application/pdf' });
}
