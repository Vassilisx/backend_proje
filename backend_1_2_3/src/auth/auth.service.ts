import { Injectable, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { User } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { createHash, randomUUID } from 'crypto';
import { PrismaService } from '../common/prisma/prisma.service';
import {
  PublicUser,
  publicUserSelect,
  serializeUser,
} from '../common/serializers';
import { createExpiryDate } from '../common/utils/duration.util';
import { getNumberEnv } from '../common/utils/env.util';
import { rethrowPrismaError } from '../common/utils/prisma-error.util';
import { buildFullName } from '../common/utils/text.util';
import { RolesService } from '../roles/roles.service';
import { LoginDto } from './dto/login.dto';
import { RefreshTokenDto } from './dto/refresh-token.dto';
import { RegisterDto } from './dto/register.dto';
import { AuthenticatedUser } from './types/authenticated-user.type';
import { JwtTokenPayload } from './types/jwt-token-payload.type';

type AuthTokens = {
  accessToken: string;
  refreshToken: string;
};

type PublicAuthUser = PublicUser;

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwtService: JwtService,
    private readonly rolesService: RolesService,
  ) {}

  async register(dto: RegisterDto) {
    try {
      const passwordHash = await this.hashValue(dto.password);
      const defaultRoleId = await this.rolesService.getDefaultUserRoleId();
      const user = await this.prisma.user.create({
        data: {
          firstName: dto.firstName,
          lastName: dto.lastName,
          fullName: buildFullName(dto.firstName, dto.lastName),
          username: dto.username,
          email: dto.email,
          passwordHash,
          userRoles: {
            create: {
              roleId: defaultRoleId,
            },
          },
        },
        select: publicUserSelect,
      });

      const tokens = await this.createSessionAndTokens(user);

      return {
        user: serializeUser(user),
        ...tokens,
      };
    } catch (error) {
      rethrowPrismaError(error, {
        conflict: 'Username or email is already in use.',
      });
    }
  }

  async login(dto: LoginDto) {
    const identifier = dto.emailOrUsername.trim().toLowerCase();
    const user = await this.prisma.user.findFirst({
      where: {
        OR: [{ email: identifier }, { username: identifier }],
      },
    });

    if (!user) {
      throw new UnauthorizedException('Invalid credentials.');
    }

    const isPasswordValid = await bcrypt.compare(dto.password, user.passwordHash);

    if (!isPasswordValid) {
      throw new UnauthorizedException('Invalid credentials.');
    }

    const publicUser = await this.prisma.user.findUnique({
      where: { id: user.id },
      select: publicUserSelect,
    });

    if (!publicUser) {
      throw new UnauthorizedException('User was not found.');
    }

    const tokens = await this.createSessionAndTokens(publicUser);

    return {
      user: serializeUser(publicUser),
      ...tokens,
    };
  }

  async refresh(dto: RefreshTokenDto) {
    let payload: JwtTokenPayload;

    try {
      payload = await this.jwtService.verifyAsync<JwtTokenPayload>(
        dto.refreshToken,
        {
          secret: process.env.JWT_REFRESH_SECRET,
        },
      );
    } catch {
      throw new UnauthorizedException('Invalid refresh token.');
    }

    if (payload.tokenType !== 'refresh') {
      throw new UnauthorizedException('Invalid refresh token.');
    }

    const session = await this.prisma.authSession.findUnique({
      where: { id: payload.sid },
      include: {
        user: {
          select: publicUserSelect,
        },
      },
    });

    if (!session || session.userId !== payload.sub) {
      throw new UnauthorizedException('Session not found.');
    }

    if (session.expiresAt.getTime() <= Date.now()) {
      await this.prisma.authSession.deleteMany({
        where: { id: session.id },
      });
      throw new UnauthorizedException('Refresh token has expired.');
    }

    const isValidRefreshToken =
      this.hashRefreshToken(dto.refreshToken) === session.refreshTokenHash;

    if (!isValidRefreshToken) {
      await this.prisma.authSession.deleteMany({
        where: { id: session.id },
      });
      throw new UnauthorizedException('Refresh token has been rotated.');
    }

    const tokens = await this.issueTokens(session.user, session.id);
    const refreshTokenHash = this.hashRefreshToken(tokens.refreshToken);

    await this.prisma.authSession.update({
      where: { id: session.id },
      data: {
        refreshTokenHash,
        expiresAt: createExpiryDate(process.env.JWT_REFRESH_TTL ?? '30d'),
      },
    });

    return {
      user: serializeUser(session.user),
      ...tokens,
    };
  }

  async me(currentUser: AuthenticatedUser) {
    const user = await this.prisma.user.findUnique({
      where: { id: currentUser.userId },
      select: publicUserSelect,
    });

    if (!user) {
      throw new NotFoundException('User was not found.');
    }

    return serializeUser(user);
  }

  async logout(currentUser: AuthenticatedUser) {
    await this.prisma.authSession.deleteMany({
      where: {
        id: currentUser.sessionId,
        userId: currentUser.userId,
      },
    });

    return { success: true };
  }

  async logoutAll(currentUser: AuthenticatedUser) {
    await this.prisma.authSession.deleteMany({
      where: {
        userId: currentUser.userId,
      },
    });

    return { success: true };
  }

  private async createSessionAndTokens(user: PublicAuthUser) {
    const session = await this.prisma.authSession.create({
      data: {
        userId: user.id,
        refreshTokenHash: '',
        expiresAt: new Date(),
      },
    });

    const tokens = await this.issueTokens(user, session.id);
    const refreshTokenHash = this.hashRefreshToken(tokens.refreshToken);

    await this.prisma.authSession.update({
      where: { id: session.id },
      data: {
        refreshTokenHash,
        expiresAt: createExpiryDate(process.env.JWT_REFRESH_TTL ?? '30d'),
      },
    });

    return tokens;
  }

  private async issueTokens(user: PublicUser, sessionId: string): Promise<AuthTokens> {
    const payload: Omit<JwtTokenPayload, 'tokenType'> = {
      sub: user.id,
      sid: sessionId,
      email: user.email,
      username: user.username,
    };

    const [accessToken, refreshToken] = await Promise.all([
      this.jwtService.signAsync(
        {
          ...payload,
          jti: randomUUID(),
          tokenType: 'access',
        },
        {
          secret: process.env.JWT_ACCESS_SECRET,
          expiresIn: process.env.JWT_ACCESS_TTL ?? '15m',
        },
      ),
      this.jwtService.signAsync(
        {
          ...payload,
          jti: randomUUID(),
          tokenType: 'refresh',
        },
        {
          secret: process.env.JWT_REFRESH_SECRET,
          expiresIn: process.env.JWT_REFRESH_TTL ?? '30d',
        },
      ),
    ]);

    return {
      accessToken,
      refreshToken,
    };
  }

  private async hashValue(value: string) {
    return bcrypt.hash(value, getNumberEnv('BCRYPT_SALT_ROUNDS', 10));
  }

  private hashRefreshToken(value: string) {
    return createHash('sha256').update(value).digest('hex');
  }
}
