import { Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { PrismaService } from '../common/prisma/prisma.service';
import { AuthorizationService } from '../authorization/authorization.service';
import { AuthenticatedUser } from './types/authenticated-user.type';
import { JwtTokenPayload } from './types/jwt-token-payload.type';

@Injectable()
export class JwtAccessStrategy extends PassportStrategy(Strategy) {
  constructor(
    configService: ConfigService,
    private readonly prisma: PrismaService,
    private readonly authorizationService: AuthorizationService,
  ) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: configService.getOrThrow<string>('JWT_ACCESS_SECRET'),
    });
  }

  async validate(payload: JwtTokenPayload): Promise<AuthenticatedUser> {
    if (payload.tokenType !== 'access') {
      throw new UnauthorizedException('Invalid access token.');
    }

    const session = await this.prisma.authSession.findUnique({
      where: { id: payload.sid },
      select: {
        id: true,
        userId: true,
      },
    });

    if (!session || session.userId !== payload.sub) {
      throw new UnauthorizedException('Session not found.');
    }

    const authContext = await this.authorizationService.getAuthorizationContextForUser(
      payload.sub,
    );

    if (!authContext) {
      throw new UnauthorizedException('User not found.');
    }

    return {
      userId: authContext.userId,
      sessionId: payload.sid,
      email: authContext.email,
      username: authContext.username,
      legacyRole: authContext.legacyRole,
      roles: authContext.roles,
      permissions: authContext.permissions,
    };
  }
}
