import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, ProductPhoto } from '@prisma/client';
import { PrismaService } from '../common/prisma/prisma.service';
import { CreateProductPhotoDto } from './dto/create-product-photo.dto';
import { UpdateProductPhotoDto } from './dto/update-product-photo.dto';

@Injectable()
export class ProductPhotosService {
  constructor(private readonly prisma: PrismaService) {}

  async create(dto: CreateProductPhotoDto) {
    const url = dto.url ?? dto.data;

    if (!url) {
      throw new BadRequestException('Photo url/data is required.');
    }

    return this.prisma.$transaction(async (tx) => {
      const product = await tx.product.findUnique({
        where: { id: dto.productId },
        select: { id: true },
      });

      if (!product) {
        throw new NotFoundException('Product was not found.');
      }

      const existingCount = await tx.productPhoto.count({
        where: { productId: dto.productId },
      });

      const photo = await tx.productPhoto.create({
        data: {
          productId: dto.productId,
          url,
          size: dto.size,
          order: existingCount + 1,
          isPrimary: existingCount === 0,
        },
      });

      await this.syncPrimaryPhotoState(
        tx,
        dto.productId,
        existingCount === 0 ? photo.id : undefined,
      );

      return tx.productPhoto.findUniqueOrThrow({
        where: { id: photo.id },
      });
    });
  }

  async update(id: string, dto: UpdateProductPhotoDto) {
    if (dto.order === undefined && dto.isPrimary === undefined) {
      throw new BadRequestException(
        'Either order or isPrimary must be provided.',
      );
    }

    return this.prisma.$transaction(async (tx) => {
      const photo = await tx.productPhoto.findUnique({
        where: { id },
      });

      if (!photo) {
        throw new NotFoundException('Product photo was not found.');
      }

      if (dto.isPrimary !== undefined) {
        await tx.productPhoto.update({
          where: { id },
          data: {
            isPrimary: dto.isPrimary,
          },
        });
      }

      if (dto.order !== undefined && dto.order !== photo.order) {
        const photos = await tx.productPhoto.findMany({
          where: { productId: photo.productId },
          orderBy: [{ order: 'asc' }, { createdAt: 'asc' }],
        });

        const orderedIds = this.buildReorderedPhotoIds(photos, id, dto.order);
        await this.applyPhotoOrdering(tx, photo.productId, orderedIds);
      }

      await this.syncPrimaryPhotoState(
        tx,
        photo.productId,
        dto.isPrimary ? id : undefined,
      );

      return tx.productPhoto.findUniqueOrThrow({
        where: { id },
      });
    });
  }

  async remove(id: string) {
    return this.prisma.$transaction(async (tx) => {
      const photo = await tx.productPhoto.findUnique({
        where: { id },
      });

      if (!photo) {
        throw new NotFoundException('Product photo was not found.');
      }

      await tx.productPhoto.delete({
        where: { id },
      });

      const remainingPhotos = await tx.productPhoto.findMany({
        where: { productId: photo.productId },
        orderBy: [{ order: 'asc' }, { createdAt: 'asc' }],
      });

      if (remainingPhotos.length > 0) {
        await this.applyPhotoOrdering(
          tx,
          photo.productId,
          remainingPhotos.map((item) => item.id),
        );
      }

      await this.syncPrimaryPhotoState(tx, photo.productId);

      return { success: true };
    });
  }

  private buildReorderedPhotoIds(
    photos: ProductPhoto[],
    targetPhotoId: string,
    requestedOrder: number,
  ) {
    const existingPhoto = photos.find((photo) => photo.id === targetPhotoId);

    if (!existingPhoto) {
      throw new NotFoundException('Product photo was not found.');
    }

    const remainingPhotos = photos.filter((photo) => photo.id !== targetPhotoId);
    const nextIndex = Math.max(
      0,
      Math.min(requestedOrder - 1, remainingPhotos.length),
    );

    remainingPhotos.splice(nextIndex, 0, existingPhoto);

    return remainingPhotos.map((photo) => photo.id);
  }

  private async applyPhotoOrdering(
    tx: Prisma.TransactionClient,
    productId: string,
    orderedIds: string[],
  ) {
    const existingPhotos = await tx.productPhoto.findMany({
      where: { productId },
      select: { id: true, order: true },
    });

    const maxOrder = existingPhotos.reduce(
      (currentMax, photo) => Math.max(currentMax, photo.order),
      0,
    );
    const temporaryOffset = maxOrder + orderedIds.length + 10;

    for (const [index, photoId] of orderedIds.entries()) {
      await tx.productPhoto.update({
        where: { id: photoId },
        data: {
          order: temporaryOffset + index,
        },
      });
    }

    for (const [index, photoId] of orderedIds.entries()) {
      await tx.productPhoto.update({
        where: { id: photoId },
        data: {
          order: index + 1,
        },
      });
    }
  }

  private async syncPrimaryPhotoState(
    tx: Prisma.TransactionClient,
    productId: string,
    preferredPrimaryId?: string,
  ) {
    const photos = await tx.productPhoto.findMany({
      where: { productId },
      orderBy: [{ order: 'asc' }, { createdAt: 'asc' }],
    });

    if (photos.length === 0) {
      await tx.product.update({
        where: { id: productId },
        data: {
          primaryPhotoUrl: null,
        },
      });
      return;
    }

    const preferredPhoto =
      preferredPrimaryId !== undefined
        ? photos.find((photo) => photo.id === preferredPrimaryId)
        : undefined;
    const currentPrimary = photos.find((photo) => photo.isPrimary);
    const primaryPhoto = preferredPhoto ?? currentPrimary ?? photos[0];

    await tx.productPhoto.updateMany({
      where: { productId },
      data: {
        isPrimary: false,
      },
    });

    await tx.productPhoto.update({
      where: { id: primaryPhoto.id },
      data: {
        isPrimary: true,
      },
    });

    await tx.product.update({
      where: { id: productId },
      data: {
        primaryPhotoUrl: primaryPhoto.url,
      },
    });
  }
}
