export const API_ERROR_CODES = [
  "AUTH_REQUIRED",
  "INVALID_INPUT",
  "FOOD_NOT_FOUND",
  "NUTRITION_PROVIDER_UNAVAILABLE",
  "BARCODE_NOT_FOUND",
  "AI_NOT_SET_UP",
  "AI_PROVIDER_FAILED",
  "PHOTO_NOT_FOUND",
  "RATE_LIMITED",
  "OFFLINE",
  "CONFIGURATION_ERROR",
  "API_ERROR"
] as const;

export type ApiErrorCode = (typeof API_ERROR_CODES)[number];

export class ApiError extends Error {
  constructor(
    public readonly code: ApiErrorCode,
    public readonly status: number,
    message: string,
    public readonly warnings: string[] = []
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export type ApiErrorResponse = {
  code?: ApiErrorCode;
  message?: string;
  warnings?: string[];
  error?: {
    code?: ApiErrorCode;
    message?: string;
    warnings?: string[];
  };
};
