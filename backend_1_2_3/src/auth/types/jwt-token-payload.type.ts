export type JwtTokenPayload = {
  sub: string;
  sid: string;
  email: string;
  username: string;
  jti?: string;
  tokenType: 'access' | 'refresh';
};
