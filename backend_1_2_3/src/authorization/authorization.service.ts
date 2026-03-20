import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { PrismaService } from '../common/prisma/prisma.service';
import { ALL_PERMISSION_KEYS, DEFAULT_ROLE_PERMISSIONS } from './permissions.constants';

@Injectable()
export class AuthorizationService {
  constructor(private readonly prisma: PrismaService) {}

  async getAuthorizationContextForUser(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        email: true,
        username: true,
        role: true,
        userRoles: {
          select: {
            role: {
              select: {
                id: true,
                name: true,
                rolePermissions: {
                  select: {
                    permissionKey: true,
                  },
                },
              },
            },
          },
        },
      },
    });

    if (!user) {
      return null;
    }

    const roles = user.userRoles.map(({ role }) => ({
      id: role.id,
      name: role.name,
    }));
    const permissions = [
      ...new Set(
        user.userRoles.flatMap(({ role }) =>
          role.rolePermissions.map((item) => item.permissionKey),
        ),
      ),
    ].sort();

    return {
      userId: user.id,
      email: user.email,
      username: user.username,
      legacyRole: user.role,
      roles,
      permissions,
    };
  }

  hasPermission(user: { permissions: string[] }, permission: string) {
    return user.permissions.includes(permission);
  }

  assertPermission(user: { permissions: string[] }, permission: string) {
    if (!this.hasPermission(user, permission)) {
      throw new ForbiddenException('Missing required permission.');
    }
  }

  assertAnyPermission(user: { permissions: string[] }, permissions: string[]) {
    if (!permissions.some((permission) => this.hasPermission(user, permission))) {
      throw new ForbiddenException('Missing required permission.');
    }
  }

  assertOwnershipOrPermission(params: {
    ownerId: string;
    currentUserId: string;
    ownPermission: string;
    anyPermission: string;
    permissions: string[];
  }) {
    if (params.permissions.includes(params.anyPermission)) {
      return;
    }

    if (
      params.ownerId === params.currentUserId &&
      params.permissions.includes(params.ownPermission)
    ) {
      return;
    }

    throw new ForbiddenException('You do not have access to this resource.');
  }

  assertValidPermissionKeys(permissionKeys: string[]) {
    const invalidPermissionKeys = permissionKeys.filter(
      (permissionKey) => !ALL_PERMISSION_KEYS.includes(permissionKey),
    );

    if (invalidPermissionKeys.length > 0) {
      throw new BadRequestException(
        `Invalid permission keys: ${invalidPermissionKeys.join(', ')}`,
      );
    }
  }

  getDefaultPermissionKeysForRole(roleName: string) {
    const permissionKeys =
      DEFAULT_ROLE_PERMISSIONS[roleName as keyof typeof DEFAULT_ROLE_PERMISSIONS];

    return permissionKeys ? [...permissionKeys] : [];
  }
}
