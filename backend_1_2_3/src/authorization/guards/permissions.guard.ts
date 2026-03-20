import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AuthenticatedUser } from '../../auth/types/authenticated-user.type';
import {
  PERMISSIONS_METADATA_KEY,
  PermissionsMetadata,
} from '../decorators/permissions.decorator';

@Injectable()
export class PermissionsGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const metadata = this.reflector.getAllAndOverride<PermissionsMetadata>(
      PERMISSIONS_METADATA_KEY,
      [context.getHandler(), context.getClass()],
    );

    if (!metadata) {
      return true;
    }

    const request = context.switchToHttp().getRequest<{ user?: AuthenticatedUser }>();
    const user = request.user;

    if (!user) {
      throw new ForbiddenException('User context is missing.');
    }

    const permissionSet = new Set(user.permissions);

    if (
      metadata.allOf &&
      !metadata.allOf.every((permission) => permissionSet.has(permission))
    ) {
      throw new ForbiddenException('Missing required permissions.');
    }

    if (
      metadata.anyOf &&
      !metadata.anyOf.some((permission) => permissionSet.has(permission))
    ) {
      throw new ForbiddenException('Missing required permissions.');
    }

    return true;
  }
}
