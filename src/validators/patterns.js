// One definition of what a lot number looks like (for example 4821 or FTL-7001).
// Used to validate input and to guard every lot lookup that comes from a URL.
export const LOT_NUMBER_PATTERN = /^[A-Za-z0-9-]{1,20}$/;
