// What the user reads when something fails. Technical details only go to the console.

/** An error whose message is written for the user. */
export class UserError extends Error {
  statusCode: number;
  constructor(message: string, statusCode = 400) {
    super(message);
    this.statusCode = statusCode;
  }
}

/** The message to show: the error's own when it was written for the user, otherwise `fallback`. */
export function userMessage(error: unknown, fallback: string) {
  if (error instanceof UserError) return error.message;
  console.error(error);
  return (error as NodeJS.ErrnoException).code === 'ENOSPC' ? 'Il n’y a plus de place sur le disque.' : fallback;
}
