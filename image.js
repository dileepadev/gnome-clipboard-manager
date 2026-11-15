// SPDX-License-Identifier: MIT

export const MAX_IMAGE_BYTES = 16 * 1024 * 1024;
export const MAX_IMAGE_PIXELS = 32 * 1024 * 1024;
export const MAX_HISTORY_BYTES = 32 * 1024 * 1024;

const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

/** Check dimensions before handing compressed data to an image decoder. */
export function pngInfo(bytes, size = bytes.length) {
    const signature = [137, 80, 78, 71, 13, 10, 26, 10];
    if (size < 57 || size > MAX_IMAGE_BYTES || bytes.length < 33 ||
        !signature.every((value, index) => bytes[index] === value) ||
        bytes[8] !== 0 || bytes[9] !== 0 || bytes[10] !== 0 || bytes[11] !== 13 ||
        String.fromCharCode(...bytes.slice(12, 16)) !== 'IHDR')
        return null;
    const read32 = offset => bytes[offset] * 16777216 + bytes[offset + 1] * 65536 +
        bytes[offset + 2] * 256 + bytes[offset + 3];
    const width = read32(16);
    const height = read32(20);
    if (!width || !height || width > 16384 || height > 16384 ||
        width * height > MAX_IMAGE_PIXELS || ![1, 2, 4, 8, 16].includes(bytes[24]) ||
        ![0, 2, 3, 4, 6].includes(bytes[25]) || bytes[26] !== 0 || bytes[27] !== 0 || bytes[28] > 1)
        return null;
    return {width, height, bytes: size};
}

function withinLimits(width, height) {
    return Number.isInteger(width) && Number.isInteger(height) && width > 0 && height > 0 &&
        width <= 16384 && height <= 16384 && width * height <= MAX_IMAGE_PIXELS;
}

function jpegSize(bytes) {
    if (bytes[0] !== 0xFF || bytes[1] !== 0xD8)
        return null;
    let offset = 2;
    while (offset + 3 < bytes.length) {
        if (bytes[offset] !== 0xFF)
            return null;
        const marker = bytes[offset + 1];
        if (marker === 0xFF) { // Fill byte.
            offset++;
            continue;
        }
        if (marker === 0x01 || (marker >= 0xD0 && marker <= 0xD7)) {
            offset += 2;
            continue;
        }
        if (marker === 0xD9 || marker === 0xDA) // End of image or start of scan.
            return null;
        const length = bytes[offset + 2] * 256 + bytes[offset + 3];
        if (length < 2)
            return null;
        if (marker >= 0xC0 && marker <= 0xCF && ![0xC4, 0xC8, 0xCC].includes(marker)) {
            if (offset + 8 >= bytes.length)
                return null;
            return {height: bytes[offset + 5] * 256 + bytes[offset + 6],
                width: bytes[offset + 7] * 256 + bytes[offset + 8]};
        }
        offset += 2 + length;
    }
    return null;
}

function webpSize(bytes) {
    const tag = (offset, length = 4) => String.fromCharCode(...bytes.slice(offset, offset + length));
    if (bytes.length < 30 || tag(0) !== 'RIFF' || tag(8) !== 'WEBP')
        return null;
    const chunk = tag(12);
    if (chunk === 'VP8 ' && bytes[23] === 0x9D && bytes[24] === 0x01 && bytes[25] === 0x2A)
        return {width: (bytes[26] | bytes[27] << 8) & 0x3FFF, height: (bytes[28] | bytes[29] << 8) & 0x3FFF};
    if (chunk === 'VP8L' && bytes[20] === 0x2F) {
        return {width: 1 + (((bytes[22] & 0x3F) << 8) | bytes[21]),
            height: 1 + (((bytes[24] & 0x0F) << 10) | (bytes[23] << 2) | ((bytes[22] & 0xC0) >> 6))};
    }
    if (chunk === 'VP8X') {
        return {width: 1 + (bytes[24] | bytes[25] << 8 | bytes[26] << 16),
            height: 1 + (bytes[27] | bytes[28] << 8 | bytes[29] << 16)};
    }
    return null;
}

function gifSize(bytes) {
    const signature = String.fromCharCode(...bytes.slice(0, 6));
    if (bytes.length < 10 || (signature !== 'GIF87a' && signature !== 'GIF89a'))
        return null;
    return {width: bytes[6] | bytes[7] << 8, height: bytes[8] | bytes[9] << 8};
}

function bmpSize(bytes) {
    if (bytes.length < 26 || bytes[0] !== 0x42 || bytes[1] !== 0x4D)
        return null;
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const header = view.getUint32(14, true);
    if (header === 12)
        return {width: view.getUint16(18, true), height: view.getUint16(20, true)};
    if (header < 40)
        return null;
    return {width: view.getInt32(18, true), height: Math.abs(view.getInt32(22, true))};
}

/**
 * Read dimensions from a non-PNG image header so oversized ("decompression bomb")
 * images are rejected before any decoder allocates pixels.
 */
export function sourceImageInfo(bytes, mimeType, size = bytes.length) {
    if (size > MAX_IMAGE_BYTES)
        return null;
    const reader = {
        'image/jpeg': jpegSize,
        'image/webp': webpSize,
        'image/gif': gifSize,
        'image/bmp': bmpSize,
        'image/x-bmp': bmpSize,
    }[mimeType];
    const dimensions = reader?.(bytes);
    if (!dimensions || !withinLimits(dimensions.width, dimensions.height))
        return null;
    return {...dimensions, bytes: size};
}

/** Validate a persisted base64 envelope without allocating its complete binary. */
export function imageInfo(data) {
    if (typeof data !== 'string' || !data.length || data.length % 4 ||
        data.length > Math.ceil(MAX_IMAGE_BYTES / 3) * 4 || /[^A-Za-z0-9+/=]/.test(data))
        return null;
    const padding = data.endsWith('==') ? 2 : data.endsWith('=') ? 1 : 0;
    if (data.indexOf('=') >= 0 && data.indexOf('=') !== data.length - padding)
        return null;
    const size = data.length / 4 * 3 - padding;
    const prefix = [];
    for (let index = 0; index < Math.min(data.length, 48); index += 4) {
        const value = alphabet.indexOf(data[index]) * 262144 +
            alphabet.indexOf(data[index + 1]) * 4096 +
            Math.max(0, alphabet.indexOf(data[index + 2])) * 64 +
            Math.max(0, alphabet.indexOf(data[index + 3]));
        prefix.push((value >> 16) & 255, (value >> 8) & 255, value & 255);
    }
    return pngInfo(new Uint8Array(prefix), size);
}

export function isImage(entry) {
    return entry?.type === 'image' && entry.mimeType === 'image/png';
}
