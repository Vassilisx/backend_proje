export type AuthenticatedUser = {
  userId: string;
  sessionId: string;
  email: string;
  username: string;
  legacyRole: string;
  roles: Array<{
    id: string;
    name: string;
  }>;
  permissions: string[];
};
