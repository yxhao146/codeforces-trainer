export interface SourceDocumentAvailability {
  readonly isClosed: boolean;
}

export function textLanguageForSubmission(programTypeId: string): string {
  if (programTypeId === '73' || programTypeId === '65') return 'python';
  if (programTypeId === '87') return 'java';
  return 'cpp';
}

export function selectSubmissionDocument<T extends SourceDocumentAvailability>(
  rightDocument: T | undefined,
  boundDocument: T | undefined
): T | undefined {
  if (rightDocument && !rightDocument.isClosed) return rightDocument;
  if (boundDocument && !boundDocument.isClosed) return boundDocument;
  return undefined;
}

export interface SourceDocumentDirtyState {
  readonly isDirty: boolean;
  getText(): string;
}

export function hasUnsavedSourceContent(document: SourceDocumentDirtyState): boolean {
  return document.isDirty && document.getText().trim().length > 0;
}
