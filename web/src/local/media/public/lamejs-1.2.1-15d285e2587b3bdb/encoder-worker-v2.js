/* Astrune local wrapper. Unmodified lamejs 1.2.1 is loaded as a separate LGPL library. */
'use strict';
importScripts('./lame.min.js');
let started = false;
self.onmessage = async event => {
  if (started || event.data?.type !== 'encode') return;
  started = true;
  try {
    const {sampleRate, channels} = event.data;
    if (sampleRate !== 44100 || !Array.isArray(channels) || channels.length < 1 || channels.length > 2 || channels.some(channel => !(channel instanceof Float32Array) || channel.length < 1 || channel.length > 26482050) || channels.some(channel => channel.length !== channels[0].length)) throw Error('Invalid audio');
    const encoder = new lamejs.Mp3Encoder(channels.length, sampleRate, 192), parts = [];
    const length = channels[0].length, blockSize = 1152, pcm = channels.map(() => new Int16Array(blockSize));
    let total = 0;
    const append = bytes => {if (bytes.length) {total += bytes.length; if (total > 18 * 1024 * 1024) throw Error('Output limit'); parts.push(new Uint8Array(bytes));}};
    for (let at = 0, blocks = 0; at < length; at += blockSize, blocks++) {
      const size = Math.min(blockSize, length - at);
      for (let channel = 0; channel < channels.length; channel++) for (let index = 0; index < size; index++) {
        const raw = channels[channel][at + index];
        if (!Number.isFinite(raw)) throw Error('Invalid sample');
        const value = Math.max(-1, Math.min(1, raw));
        pcm[channel][index] = value < 0 ? value * 32768 : value * 32767;
      }
      append(encoder.encodeBuffer(pcm[0].subarray(0, size), channels.length === 2 ? pcm[1].subarray(0, size) : undefined));
      if (blocks % 32 === 0) {self.postMessage({type: 'progress', progress: at / length}); await new Promise(resolve => setTimeout(resolve, 0));}
    }
    append(encoder.flush());
    const output = new Uint8Array(total); let offset = 0;
    for (const part of parts) {output.set(part, offset); offset += part.length;}
    self.postMessage({type: 'done', buffer: output.buffer}, [output.buffer]);
  } catch {self.postMessage({type: 'error'});}
  self.close();
};
