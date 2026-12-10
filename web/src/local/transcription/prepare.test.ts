import {describe, expect, it} from 'vitest';
import {parseTranscriptionRecord, recordedFocusMode, type TranscriptionRecord} from '../../../../src/score/transcription';
import {prepareTranscriptionPcm} from './prepare';

describe('recording modes in saved projects', () => {
  const hash = '0'.repeat(64);
  const record:TranscriptionRecord = {
    format:'shengxu-browser-transcription/1', backendId:'basic-pitch-onnx-web', backendVersion:'0.4.0-web3',
    weightsSha256:'2c3c1d144bfa61ad236e92e169c13535c880469a12a047d4e73451f2c059a0ec',
    workerSha256:hash, runtimeLockSha256:hash, sourceAssetId:'source', sourceSha256:hash,
    rangeStartSec:0, rangeEndSec:1, pcm:{sha256:hash,sampleRate:22050,channels:1,frames:22050},
    artifactAssetId:'artifact', artifactSha256:hash,
    parameters:{onsetThreshold:0.5,frameThreshold:0.3,minimumNoteFrames:11,inferOnsets:true,
      melodiaTrick:true,includePitchBends:false,multiplePitchBends:false},
  };
  it.each(['full','vocal-focus'] as const)('restores the selected %s preprocessing from the saved record', focusMode => {
    const saved = JSON.parse(JSON.stringify({...record,parameters:{...record.parameters,focusMode}}));
    expect(recordedFocusMode(parseTranscriptionRecord(saved))).toBe(focusMode);
  });
  it('keeps an unlabelled v3 ambiguous and recovers the only mode of old v1/v2 records', () => {
    expect(recordedFocusMode(parseTranscriptionRecord(record))).toBeUndefined();
    for (const backendVersion of ['0.4.0-web1','0.4.0-web2']) {
      expect(recordedFocusMode(parseTranscriptionRecord({...record,backendVersion}))).toBe('full');
    }
    expect(() => parseTranscriptionRecord({...record,parameters:{...record.parameters,focusMode:'unknown'}})).toThrow();
  });
});

describe('multichannel recordings', () => {
  it.each([3,6])('preserves a melody present only in the third channel of a %i-channel recording', async count => {
    const sampleRate = 24000, length = 2400;
    const channels = Array.from({length:count}, () => new Float32Array(length));
    for (let frame=0;frame<length;frame++) channels[2][frame]=Math.sin(2*Math.PI*440*frame/sampleRate)*0.6;
    const buffer = {length,sampleRate,numberOfChannels:count,getChannelData:(channel:number)=>channels[channel]};
    const focused = await prepareTranscriptionPcm(buffer,0,length,{mode:'vocal-focus'});
    const full = await prepareTranscriptionPcm(buffer,0,length,{mode:'full'});
    let signalEnergy=0, differenceEnergy=0;
    for (let frame=300;frame<length;frame++) {
      signalEnergy += focused[frame]**2;
      differenceEnergy += (focused[frame] - focused[frame-Math.round(sampleRate/440)])**2;
    }
    expect(signalEnergy/(length-300)).toBeGreaterThan(0.005);
    expect(differenceEnergy/signalEnergy).toBeLessThan(0.01);
    expect(full[100]).toBeCloseTo(channels[2][100]/count,6);
  });
});
