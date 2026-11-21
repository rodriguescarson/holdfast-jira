// A UserError carries a message meant for the person using the app. Anything else is a bug or an outage.
export class UserError extends Error {
  constructor(message) {
    super(message);
    this.name = 'UserError';
  }
}

export function messageOf(err) {
  if (err instanceof UserError) return err.message;
  if (err && err.name === 'JiraError') return err.userMessage;
  return `Holdfast hit an unexpected error: ${err?.message ?? err}`;
}
