import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AuthenticatedUser } from '../auth/types/authenticated-user.type';
import { AuthorizationService } from '../authorization/authorization.service';
import { PERMISSIONS } from '../authorization/permissions.constants';
import { PrismaService } from '../common/prisma/prisma.service';
import {
  commentWithRelationsInclude,
  serializeComment,
} from '../common/serializers';
import { CommentQueryDto } from './dto/comment-query.dto';
import { CreateCommentDto } from './dto/create-comment.dto';
import { UpdateCommentDto } from './dto/update-comment.dto';

@Injectable()
export class CommentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authorizationService: AuthorizationService,
  ) {}

  async create(dto: CreateCommentDto, currentUser: AuthenticatedUser) {
    this.validateCommentText(dto.title ?? null, dto.content ?? null);

    return this.prisma.$transaction(async (tx) => {
      const product = await tx.product.findUnique({
        where: { id: dto.productId },
        select: { id: true },
      });

      if (!product) {
        throw new NotFoundException('Product was not found.');
      }

      const comment = await tx.productComment.create({
        data: {
          productId: dto.productId,
          userId: currentUser.userId,
          title: dto.title ?? null,
          content: dto.content ?? null,
          rating: dto.rating,
        },
        include: commentWithRelationsInclude,
      });

      await this.syncProductCommentStats(tx, dto.productId);

      return serializeComment(comment);
    });
  }

  async findAll(query: CommentQueryDto) {
    const comments = await this.prisma.productComment.findMany({
      where: {
        productId: query.productId,
        rating: query.rating,
      },
      include: commentWithRelationsInclude,
      orderBy: { createdAt: 'desc' },
    });

    return comments.map((comment) => serializeComment(comment));
  }

  async findOne(id: string) {
    const comment = await this.prisma.productComment.findUnique({
      where: { id },
      include: commentWithRelationsInclude,
    });

    if (!comment) {
      throw new NotFoundException('Comment was not found.');
    }

    return serializeComment(comment);
  }

  async update(
    id: string,
    dto: UpdateCommentDto,
    currentUser: AuthenticatedUser,
  ) {
    return this.prisma.$transaction(async (tx) => {
      const existingComment = await tx.productComment.findUnique({
        where: { id },
      });

      if (!existingComment) {
        throw new NotFoundException('Comment was not found.');
      }

      this.authorizationService.assertOwnershipOrPermission({
        ownerId: existingComment.userId,
        currentUserId: currentUser.userId,
        ownPermission: PERMISSIONS.COMMENTS.UPDATE_OWN,
        anyPermission: PERMISSIONS.COMMENTS.UPDATE_ANY,
        permissions: currentUser.permissions,
      });

      const nextTitle = dto.title !== undefined ? dto.title : existingComment.title;
      const nextContent =
        dto.content !== undefined ? dto.content : existingComment.content;

      this.validateCommentText(nextTitle ?? null, nextContent ?? null);

      const comment = await tx.productComment.update({
        where: { id },
        data: {
          title: dto.title !== undefined ? dto.title : undefined,
          content: dto.content !== undefined ? dto.content : undefined,
          rating: dto.rating,
        },
        include: commentWithRelationsInclude,
      });

      await this.syncProductCommentStats(tx, existingComment.productId);

      return serializeComment(comment);
    });
  }

  async remove(id: string, currentUser: AuthenticatedUser) {
    return this.prisma.$transaction(async (tx) => {
      const existingComment = await tx.productComment.findUnique({
        where: { id },
      });

      if (!existingComment) {
        throw new NotFoundException('Comment was not found.');
      }

      this.authorizationService.assertOwnershipOrPermission({
        ownerId: existingComment.userId,
        currentUserId: currentUser.userId,
        ownPermission: PERMISSIONS.COMMENTS.DELETE_OWN,
        anyPermission: PERMISSIONS.COMMENTS.DELETE_ANY,
        permissions: currentUser.permissions,
      });

      await tx.productComment.delete({
        where: { id },
      });

      await this.syncProductCommentStats(tx, existingComment.productId);

      return { success: true };
    });
  }

  private validateCommentText(
    title: string | null | undefined,
    content: string | null | undefined,
  ) {
    if (title == null && content != null) {
      throw new BadRequestException(
        'Content cannot be provided when title is null.',
      );
    }
  }

  private async syncProductCommentStats(
    tx: Prisma.TransactionClient,
    productId: string,
  ) {
    const aggregate = await tx.productComment.aggregate({
      where: { productId },
      _avg: { rating: true },
      _count: { _all: true },
    });

    await tx.product.update({
      where: { id: productId },
      data: {
        commentCount: aggregate._count._all,
        averageRating: new Prisma.Decimal(aggregate._avg.rating ?? 0).toDecimalPlaces(
          2,
        ),
      },
    });
  }
}
