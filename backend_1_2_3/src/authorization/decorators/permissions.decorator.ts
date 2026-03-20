import { SetMetadata } from '@nestjs/common';

export const PERMISSIONS_METADATA_KEY = 'permissions_metadata_key';

export type PermissionsMetadata = {
  allOf?: string[];
  anyOf?: string[];
};

export function RequirePermissions(...permissions: string[]) {
  return SetMetadata(PERMISSIONS_METADATA_KEY, {
    allOf: permissions,
  } satisfies PermissionsMetadata);
}

export function RequireAnyPermissions(...permissions: string[]) {
  return SetMetadata(PERMISSIONS_METADATA_KEY, {
    anyOf: permissions,
  } satisfies PermissionsMetadata);
}
