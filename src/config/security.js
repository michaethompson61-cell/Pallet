import { env } from './env.js';

// Remote media is allow-listed on purpose. Add a host here before using it in src/data/lots.json.
export const IMAGE_HOSTS = ['https://images.pexels.com', 'https://lh3.googleusercontent.com'];
export const VIDEO_HOSTS = ['https://videos.pexels.com'];

export const helmetOptions = {
  contentSecurityPolicy: {
    useDefaults: false,
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'"],
      styleSrc: ["'self'"],
      imgSrc: ["'self'", 'data:', ...IMAGE_HOSTS],
      mediaSrc: ["'self'", ...VIDEO_HOSTS],
      fontSrc: ["'self'"],
      connectSrc: ["'self'"],
      objectSrc: ["'none'"],
      baseUri: ["'self'"],
      formAction: ["'self'"],
      frameAncestors: ["'none'"],
      ...(env.isProduction ? { upgradeInsecureRequests: [] } : {}),
    },
  },
  hsts: env.isProduction ? { maxAge: 63072000, includeSubDomains: true, preload: true } : false,
  referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
};
