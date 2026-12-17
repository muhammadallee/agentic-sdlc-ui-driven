export type EngineErrorCode = 'not_found' | 'invalid' | 'forbidden' | 'conflict' | 'policy' | 'locked';

export class EngineError extends Error {
  readonly code: EngineErrorCode;
  constructor(code: EngineErrorCode, message: string) {
    super(message);
    this.name = 'EngineError';
    this.code = code;
  }
}
