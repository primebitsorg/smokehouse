// Minimal ustar archive builder for unit tests: no filesystem or child
// processes involved. The archive bytes are all ASCII so they round-trip
// through a UTF-8 memfs string file (bytes 0x00-0x7f encode as themselves).
const BLOCK = 512;
const CHECKSUM_FIELD = 148;
const TYPEFLAG_FIELD = 156;
const SIZE_FIELD = 124;

const writeText = (
	buffer: Uint8Array,
	offset: number,
	text: string,
): void => {
	for (let index = 0; index < text.length; index += 1) {
		buffer[offset + index] = text.charCodeAt(index);
	}
};

const writeOctal = (
	buffer: Uint8Array,
	offset: number,
	width: number,
	value: number,
): void => {
	writeText(buffer, offset, value.toString(8).padStart(width - 1, '0'));
};

const writeHeader = (name: string, size: number): Uint8Array => {
	const header = new Uint8Array(BLOCK);
	writeText(header, 0, name);
	writeOctal(header, 100, 8, 0o644); // mode
	writeOctal(header, 108, 8, 0); // uid
	writeOctal(header, 116, 8, 0); // gid
	writeOctal(header, SIZE_FIELD, 12, size);
	writeOctal(header, 136, 12, 0); // mtime
	for (let index = CHECKSUM_FIELD; index < CHECKSUM_FIELD + 8; index += 1) {
		header[index] = 0x20;
	}
	header[TYPEFLAG_FIELD] = 0x30; // regular file
	writeText(header, 257, 'ustar');
	writeText(header, 263, '00');
	let checksum = 0;
	for (const byte of header) {
		checksum += byte;
	}
	writeText(
		header,
		CHECKSUM_FIELD,
		checksum.toString(8).padStart(6, '0'),
	);
	header[CHECKSUM_FIELD + 6] = 0;
	header[CHECKSUM_FIELD + 7] = 0x20;
	return header;
};

const assertAscii = (text: string): void => {
	for (const char of text) {
		if (char.charCodeAt(0) > 0x7f) {
			throw new Error('createTarball expects ASCII content');
		}
	}
};

/** Build an uncompressed tar archive containing `files` as a memfs string. */
export const createTarball = (files: Record<string, string>): string => {
	const blocks: Uint8Array[] = [];
	for (const [name, content] of Object.entries(files)) {
		assertAscii(content);
		if (content.length >= BLOCK) {
			throw new Error(`tarball fixture entry is too large: ${name}`);
		}
		const body = new Uint8Array(BLOCK);
		writeText(body, 0, content);
		blocks.push(writeHeader(name, content.length), body);
	}
	blocks.push(new Uint8Array(BLOCK * 2));
	let archive = '';
	for (const block of blocks) {
		for (const byte of block) {
			archive += String.fromCharCode(byte);
		}
	}
	return archive;
};

/** Build a package tarball whose `package/package.json` holds `packageJson`. */
export const createPackageTarball = (packageJson: string): string =>
	createTarball({ 'package/package.json': packageJson });
