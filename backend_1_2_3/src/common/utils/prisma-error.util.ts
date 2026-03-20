import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';

type PrismaErrorMessages = {
  conflict?: string;
  foreignKey?: string;
  notFound?: string;
};

export function rethrowPrismaError(
  error: unknown,
  messages: PrismaErrorMessages = {},
): never {
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    if (error.code === 'P2002') {
      throw new ConflictException(messages.conflict ?? 'Record already exists.');
    }

    if (error.code === 'P2003') {
      throw new BadRequestException(
        messages.foreignKey ?? 'Related record was not found.',
      );
    }

    if (error.code === 'P2025') {
      throw new NotFoundException(messages.notFound ?? 'Record was not found.');
    }
  }

  throw error;
}
