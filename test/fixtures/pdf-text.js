// The text a PDF made by pdf-lib draws, for tests (MOS-34). Not a general
// PDF reader: it inflates each content stream and reads the hex strings
// pdf-lib writes for the standard fonts, one Tj per drawn piece of text,
// in drawing order. Not a test file: it has no tests of its own.

const zlib = require('zlib');

/**
 * @param {Uint8Array} bytes
 * @return {string[]} each piece of text drawn, in order
 */
function pdfText(bytes) {
    const raw = Buffer.from(bytes);
    const latin = raw.toString('latin1');
    /** @type {string[]} */
    const out = [];
    const re = /stream\r?\n/g;
    let m;
    while ((m = re.exec(latin))) {
        const start = m.index + m[0].length;
        const end = latin.indexOf('endstream', start);
        if (end < 0) break;
        let body;
        try {
            body = zlib.inflateSync(raw.subarray(start, end)).toString('latin1');
        } catch (e) {
            continue;
        }
        for (const t of body.matchAll(/<([0-9A-Fa-f]*)>\s*Tj/g)) {
            out.push(Buffer.from(t[1], 'hex').toString('latin1'));
        }
        re.lastIndex = end;
    }
    return out;
}

module.exports = { pdfText };
