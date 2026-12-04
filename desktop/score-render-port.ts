/** Fixed trusted score engine. The service owns jobs, output bytes and publication. */
export interface ScoreEngineIdentity {
  format:'shengxu-score-render-identity/1';
  engine:{name:'Verovio';version:'6.3.0';toolkitSha256:string};
  adapter:{manifestSha256:string};
  printer:{name:'Electron';appVersion:string;electronVersion:string;platform:string;moduleSha256:string;layout:'a4-portrait-v1'};
}
export type ScoreEngineStatus =
  | {state:'ready';identity:ScoreEngineIdentity;quality:'NOT_EVALUATED'}
  | {state:'ready';identity:{format:'shengxu-browser-score-render-identity/1';engine:{name:'Verovio';version:'6.3.0'};printer:{name:'Browser';layout:'a4-portrait-v1'}};quality:'NOT_EVALUATED'}
  | {state:'unavailable';reason:string;quality:'NOT_EVALUATED'};
export interface ScoreRenderRequest {
  xml:string;xmlSha256:string;identity:ScoreEngineIdentity;
  includePdf:boolean;layoutPreset:'a4-portrait-v1';
}
export interface ScoreRenderResult {
  pdf?:Uint8Array;
  pageCount:number;
  pages:{page:number;sha256:string;bytes:number}[];
  engineIdentity:ScoreEngineIdentity;
  engine:{name:'Verovio';version:string};
  logs:{stage:string;text:string}[];
  appliedOptions:Record<string,unknown>;
  lifecycle:{workerExitCode:0;toolkitDestroyed:true;print?:{windowDestroyed:true;pdfPromiseSettled:true}};
}
export interface ScoreRenderPort {
  status():Promise<ScoreEngineStatus>;
  render(request:ScoreRenderRequest,signal:AbortSignal,context?:{environmentRoot:string}):Promise<ScoreRenderResult>;
  stop():void;
  drain():Promise<void>;
}
