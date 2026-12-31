import JSZip from 'jszip';
import { convertMidiBufferToMusicXML } from './midi-loader';

/**
 * Loads a digital score file (.xml, .musicxml, compressed .mxl, or Standard MIDI .mid/.midi)
 * into a unified MusicXML string.
 * - For .mxl archives, parses META-INF/container.xml to locate the primary rootfile.
 * - For .mid/.midi files, converts SMF tracks directly into MusicXML 3.1.
 */
export async function loadMusicXMLFile(file: File): Promise<string> {
  const lowerName = file.name.toLowerCase();
  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);

  const isMidiHeader =
    bytes.length >= 4 &&
    bytes[0] === 0x4d && // M
    bytes[1] === 0x54 && // T
    bytes[2] === 0x68 && // h
    bytes[3] === 0x64; // d

  if (lowerName.endsWith('.mid') || lowerName.endsWith('.midi') || isMidiHeader) {
    return convertMidiBufferToMusicXML(buffer, file.name);
  }

  const isZipHeader =
    bytes.length >= 4 &&
    bytes[0] === 0x50 &&
    bytes[1] === 0x4b &&
    bytes[2] === 0x03 &&
    bytes[3] === 0x04;

  if (lowerName.endsWith('.mxl') || isZipHeader) {
    return extractMxlBuffer(buffer);
  }

  return new TextDecoder('utf-8').decode(buffer);
}

export async function extractMxlBuffer(buffer: ArrayBuffer): Promise<string> {
  const zip = await JSZip.loadAsync(buffer);

  // Step 1: Try META-INF/container.xml
  const containerFile = zip.file('META-INF/container.xml');
  if (containerFile) {
    const containerXml = await containerFile.async('string');
    const parser = new DOMParser();
    const doc = parser.parseFromString(containerXml, 'application/xml');
    const rootfiles = Array.from(doc.getElementsByTagName('rootfile'));
    for (const rf of rootfiles) {
      const fullPath = rf.getAttribute('full-path');
      if (fullPath) {
        const entry = zip.file(fullPath);
        if (entry) {
          return await entry.async('string');
        }
      }
    }
  }

  // Step 2: Fallback to first .xml / .musicxml outside META-INF
  const candidates = Object.keys(zip.files).filter((path) => {
    const lower = path.toLowerCase();
    return (
      !lower.startsWith('meta-inf/') &&
      !zip.files[path].dir &&
      (lower.endsWith('.xml') || lower.endsWith('.musicxml'))
    );
  });

  if (candidates.length === 0) {
    throw new Error('压缩包中未找到有效的 MusicXML 乐谱文件。');
  }

  return await zip.files[candidates[0]].async('string');
}
