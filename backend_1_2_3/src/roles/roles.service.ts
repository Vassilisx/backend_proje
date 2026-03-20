import {
  BadRequestException,
  Injectable,
  NotFoundException,
  OnModuleInit,
} from '@nestjs/common';
import { rethrowPrismaError } from '../common/utils/prisma-error.util';
import { PrismaService } from '../common/prisma/prisma.service';
import { AuthorizationService } from '../authorization/authorization.service';
import { ALL_PERMISSION_KEYS, DEFAULT_ROLE_PERMISSIONS } from '../authorization/permissions.constants';
import { CreateRoleDto } from './dto/create-role.dto';
import { UpdateRolePermissionsDto } from './dto/update-role-permissions.dto';

@Injectable()
export class RolesService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authorizationService: AuthorizationService,
  ) {}

  async onModuleInit() {
    await this.bootstrapRoles();
  }

  async bootstrapRoles() {
    const roleNames = Object.keys(DEFAULT_ROLE_PERMISSIONS);

    for (const roleName of roleNames) {
      await this.prisma.role.upsert({
        where: { name: roleName },
        update: {},
        create: { name: roleName },
      });
    }

    const roles = await this.prisma.role.findMany({
      include: {
        rolePermissions: true,
      },
    });

    for (const role of roles) {
      if (role.rolePermissions.length > 0) {
        continue;
      }

      const permissionKeys = this.authorizationService.getDefaultPermissionKeysForRole(
        role.name,
      );

      if (permissionKeys.length === 0) {
        continue;
      }

      await this.prisma.rolePermission.createMany({
        data: permissionKeys.map((permissionKey) => ({
          roleId: role.id,
          permissionKey,
        })),
        skipDuplicates: true,
      });
    }

    const users = await this.prisma.user.findMany({
      select: {
        id: true,
        role: true,
        userRoles: {
          select: {
            roleId: true,
          },
        },
      },
    });

    const roleMap = new Map(
      (
        await this.prisma.role.findMany({
          select: {
            id: true,
            name: true,
          },
        })
      ).map((role) => [role.name, role.id]),
    );

    for (const user of users) {
      if (user.userRoles.length > 0) {
        continue;
      }

      const fallbackRoleName = user.role ?? 'USER';
      const roleId = roleMap.get(fallbackRoleName) ?? roleMap.get('USER');

      if (!roleId) {
        throw new BadRequestException('Default USER role was not found.');
      }

      await this.prisma.userRoleAssignment.create({
        data: {
          userId: user.id,
          roleId,
        },
      });
    }
  }

  async findAll() {
    const roles = await this.prisma.role.findMany({
      include: {
        rolePermissions: {
          orderBy: { permissionKey: 'asc' },
        },
      },
      orderBy: { name: 'asc' },
    });

    return roles.map((role) => this.serializeRole(role));
  }

  async findOne(id: string) {
    const role = await this.prisma.role.findUnique({
      where: { id },
      include: {
        rolePermissions: {
          orderBy: { permissionKey: 'asc' },
        },
      },
    });

    if (!role) {
      throw new NotFoundException('Role was not found.');
    }

    return this.serializeRole(role);
  }

  async create(dto: CreateRoleDto) {
    this.authorizationService.assertValidPermissionKeys(dto.permissionKeys ?? []);

    try {
      const role = await this.prisma.role.create({
        data: {
          name: dto.name,
          rolePermissions: dto.permissionKeys
            ? {
                createMany: {
                  data: dto.permissionKeys.map((permissionKey) => ({
                    permissionKey,
                  })),
                  skipDuplicates: true,
                },
              }
            : undefined,
        },
        include: {
          rolePermissions: {
            orderBy: { permissionKey: 'asc' },
          },
        },
      });

      return this.serializeRole(role);
    } catch (error) {
      rethrowPrismaError(error, {
        conflict: 'Role name is already in use.',
      });
    }
  }

  async updatePermissions(id: string, dto: UpdateRolePermissionsDto) {
    this.authorizationService.assertValidPermissionKeys(dto.permissionKeys);

    const role = await this.prisma.role.findUnique({
      where: { id },
      select: { id: true },
    });

    if (!role) {
      throw new NotFoundException('Role was not found.');
    }

    return this.prisma.$transaction(async (tx) => {
      await tx.rolePermission.deleteMany({
        where: { roleId: id },
      });

      if (dto.permissionKeys.length > 0) {
        await tx.rolePermission.createMany({
          data: dto.permissionKeys.map((permissionKey) => ({
            roleId: id,
            permissionKey,
          })),
          skipDuplicates: true,
        });
      }

      const updatedRole = await tx.role.findUniqueOrThrow({
        where: { id },
        include: {
          rolePermissions: {
            orderBy: { permissionKey: 'asc' },
          },
        },
      });

      return this.serializeRole(updatedRole);
    });
  }

  async getDefaultUserRoleId() {
    const role = await this.prisma.role.findUnique({
      where: { name: 'USER' },
      select: { id: true },
    });

    if (!role) {
      await this.bootstrapRoles();
      const fallbackRole = await this.prisma.role.findUnique({
        where: { name: 'USER' },
        select: { id: true },
      });

      if (!fallbackRole) {
        throw new NotFoundException('Default USER role was not found.');
      }

      return fallbackRole.id;
    }

    return role.id;
  }

  getPermissionCatalog() {
    return ALL_PERMISSION_KEYS;
  }

  private serializeRole(role: {
    id: string;
    name: string;
    rolePermissions: Array<{ permissionKey: string }>;
  }) {
    return {
      id: role.id,
      name: role.name,
      permissionKeys: role.rolePermissions.map((item) => item.permissionKey),
    };
  }
}
