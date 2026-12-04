import type {GuzhengProfile} from './guzheng-types';

export interface PerformerDeclaration {
  performer_name:string; performer_role:string; reviewed_on:string;
  performed:true; outcome:'confirmed'|'needs_changes'; notes:string;
}
export interface PerformerTrialInput {
  revision_id:string; score_artifact_id:string; start_sec:number; end_sec:number;
}
export interface PerformerReviewAppend {
  operation_id:string; project_id:string; expected_generation:number;
  kind:'tuning'|'trial'; profile:GuzhengProfile; declaration:PerformerDeclaration;
  trial?:PerformerTrialInput; supersedes?:string;
}
export interface PerformerEvidenceRef {asset_revision_id:string;hash:string;bytes:number}
export interface PerformerTrialBinding extends PerformerTrialInput {
  document_id:string; document_hash:string; score_hash:string; score_bytes:number;
}
export interface PerformerReviewDeclarationBody {
  schema_version:1; id:string; project_id:string; created_at:string; action:'declare';
  kind:'tuning'|'trial'; profile:GuzhengProfile; profile_hash:string;
  declaration:PerformerDeclaration; trial:PerformerTrialBinding|null;
  evidence:PerformerEvidenceRef[]; supersedes:string|null;
}
export interface PerformerReviewRevocationBody {
  schema_version:1; id:string; project_id:string; created_at:string; action:'revoke';
  target_id:string; reason:string;
}
export type PerformerReviewBody=PerformerReviewDeclarationBody|PerformerReviewRevocationBody;
export interface PerformerReviewView {
  body:PerformerReviewBody; origin:'ui'|'package_import';
  status:'applicable'|'changed'|'revoked'|'superseded'|'imported-not-reverified'|'no-current-profile'|'revocation';
}
export interface PerformerReviewRead {
  profile_hash:string|null; items:PerformerReviewView[];
  targets:{revision_id:string;document_id:string;duration_sec:number;
    score_artifacts:{id:string;label:string;hash:string;bytes:number}[]}[];
}
export type PerformerReviewCall=(tool:'ui_performer_review_read'|'ui_performer_review_append'|'ui_performer_review_revoke',params:Record<string,unknown>)=>Promise<unknown>;
