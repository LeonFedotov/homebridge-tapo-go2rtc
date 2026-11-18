/** An error reported by the camera for one request, carrying its TAPO `error_code`. */
export type TapoApiError = Error & { readonly code: number };

export function tapoApiError(code: number, message: string): TapoApiError {
  return Object.assign(new Error(message), { code });
}

/** The TAPO `error_code` behind `err`, if the camera reported one. */
export function tapoErrorCode(err: unknown): number | undefined {
  const code = (err as { code?: unknown } | null | undefined)?.code;
  return typeof code === "number" ? code : undefined;
}
