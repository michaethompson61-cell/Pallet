export class HttpError extends Error {
  constructor(status, message, fields = null) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
    this.fields = fields;
  }
}
