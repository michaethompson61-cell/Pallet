import { HttpError } from '../utils/httpError.js';
import { fieldErrors } from '../validators/schemas.js';

// For JSON API routes: validates req[source] and stores the clean result on req.valid.
export const validate = (schema, source = 'body') => (req, res, next) => {
  const result = schema.safeParse(req[source] ?? {});

  if (!result.success) {
    const fields = fieldErrors(result.error);
    return next(new HttpError(422, Object.values(fields)[0], fields));
  }

  req.valid = { ...req.valid, [source]: result.data };
  next();
};
