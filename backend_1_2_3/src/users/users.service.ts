import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../common/prisma/prisma.service';
import { AuthenticatedUser } from '../auth/types/authenticated-user.type';
import { AuthorizationService } from '../authorization/authorization.service';
import { PERMISSIONS } from '../authorization/permissions.constants';
import {
  publicUserSelect,
  serializeUser,
} from '../common/serializers';
import { getNumberEnv } from '../common/utils/env.util';
import { rethrowPrismaError } from '../common/utils/prisma-error.util';
import { buildFullName } from '../common/utils/text.util';
import { UpdateUserRolesDto } from './dto/update-user-roles.dto';
import { UpdateUserDto } from './dto/update-user.dto';
import * as bcrypt from 'bcrypt';

@Injectable()
export class UsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authorizationService: AuthorizationService,
  ) {}

  async findAll(currentUser: AuthenticatedUser) {
    const users = await this.prisma.user.findMany({
      where: this.authorizationService.hasPermission(
        currentUser,
        PERMISSIONS.USERS.READ_ANY,
      )
        ? undefined
        : { id: currentUser.userId },
      select: publicUserSelect,
      orderBy: { createdAt: 'desc' },
    });

    return users.map((user) => serializeUser(user));
  }

  async findOne(id: string, currentUser: AuthenticatedUser) {
    this.authorizationService.assertOwnershipOrPermission({
      ownerId: id,
      currentUserId: currentUser.userId,
      ownPermission: PERMISSIONS.USERS.READ_OWN,
      anyPermission: PERMISSIONS.USERS.READ_ANY,
      permissions: currentUser.permissions,
    });

    const user = await this.prisma.user.findUnique({
      where: { id },
      select: publicUserSelect,
    });

    if (!user) {
      throw new NotFoundException('User was not found.');
    }

    return serializeUser(user);
  }

  async update(id: string, dto: UpdateUserDto, currentUser: AuthenticatedUser) {
    this.authorizationService.assertOwnershipOrPermission({
      ownerId: id,
      currentUserId: currentUser.userId,
      ownPermission: PERMISSIONS.USERS.UPDATE_OWN,
      anyPermission: PERMISSIONS.USERS.UPDATE_ANY,
      permissions: currentUser.permissions,
    });

    const existingUser = await this.prisma.user.findUnique({
      where: { id },
    });

    if (!existingUser) {
      throw new NotFoundException('User was not found.');
    }

    const firstName = dto.firstName ?? existingUser.firstName;
    const lastName = dto.lastName ?? existingUser.lastName;
    const passwordHash = dto.password
      ? await bcrypt.hash(dto.password, getNumberEnv('BCRYPT_SALT_ROUNDS', 10))
      : undefined;

    try {
      const updatedUser = await this.prisma.user.update({
        where: { id },
        data: {
          firstName: dto.firstName,
          lastName: dto.lastName,
          fullName: buildFullName(firstName, lastName),
          username: dto.username,
          email: dto.email,
          passwordHash,
        },
        select: publicUserSelect,
      });

      return serializeUser(updatedUser);
    } catch (error) {
      rethrowPrismaError(error, {
        conflict: 'Username or email is already in use.',
        notFound: 'User was not found.',
      });
    }
  }

  async updateRoles(id: string, dto: UpdateUserRolesDto) {
    const user = await this.prisma.user.findUnique({
      where: { id },
      select: { id: true },
    });

    if (!user) {
      throw new NotFoundException('User was not found.');
    }

    const roles = await this.prisma.role.findMany({
      where: {
        id: { in: dto.roleIds },
      },
      select: { id: true },
    });

    if (roles.length !== dto.roleIds.length) {
      throw new ForbiddenException('One or more roles were not found.');
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.userRoleAssignment.deleteMany({
        where: { userId: id },
      });

      if (dto.roleIds.length > 0) {
        await tx.userRoleAssignment.createMany({
          data: dto.roleIds.map((roleId) => ({
            userId: id,
            roleId,
          })),
          skipDuplicates: true,
        });
      }
    });

    const updatedUser = await this.prisma.user.findUnique({
      where: { id },
      select: publicUserSelect,
    });

    if (!updatedUser) {
      throw new NotFoundException('User was not found.');
    }

    return serializeUser(updatedUser);
  }
}
