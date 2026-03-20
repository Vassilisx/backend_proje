import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../common/prisma/prisma.service';
import {
  productWithRelationsInclude,
  serializeProduct,
} from '../common/serializers';
import { rethrowPrismaError } from '../common/utils/prisma-error.util';
import { slugifyText } from '../common/utils/slug.util';
import { CreateProductDto } from './dto/create-product.dto';
import { ProductQueryDto } from './dto/product-query.dto';
import { UpdateProductDto } from './dto/update-product.dto';

@Injectable()
export class ProductsService {
  constructor(private readonly prisma: PrismaService) {}

  async create(dto: CreateProductDto) {
    try {
      const product = await this.prisma.product.create({
        data: {
          categoryId: dto.categoryId,
          name: dto.name,
          slug: dto.slug ? slugifyText(dto.slug) : slugifyText(dto.name),
          shortDescription: dto.shortDescription,
          longDescription: dto.longDescription,
          price: new Prisma.Decimal(dto.price),
          stockQuantity: dto.stockQuantity,
        },
        include: productWithRelationsInclude,
      });

      return serializeProduct(product);
    } catch (error) {
      rethrowPrismaError(error, {
        conflict: 'Product slug must be unique.',
        foreignKey: 'Category was not found.',
      });
    }
  }

  async findAll(query: ProductQueryDto) {
    if (
      query.minPrice !== undefined &&
      query.maxPrice !== undefined &&
      query.minPrice > query.maxPrice
    ) {
      throw new BadRequestException('min_price cannot be greater than max_price.');
    }

    const where: Prisma.ProductWhereInput = {
      categoryId: query.categoryId,
      price: {
        gte:
          query.minPrice !== undefined
            ? new Prisma.Decimal(query.minPrice)
            : undefined,
        lte:
          query.maxPrice !== undefined
            ? new Prisma.Decimal(query.maxPrice)
            : undefined,
      },
      averageRating:
        query.minRating !== undefined
          ? {
              gte: new Prisma.Decimal(query.minRating),
            }
          : undefined,
    };

    const products = await this.prisma.product.findMany({
      where,
      include: productWithRelationsInclude,
      orderBy: this.buildOrderBy(query.sort),
    });

    return products.map((product) => serializeProduct(product));
  }

  async findOne(id: string) {
    const product = await this.prisma.product.findUnique({
      where: { id },
      include: productWithRelationsInclude,
    });

    if (!product) {
      throw new NotFoundException('Product was not found.');
    }

    return serializeProduct(product);
  }

  async update(id: string, dto: UpdateProductDto) {
    const existingProduct = await this.prisma.product.findUnique({
      where: { id },
    });

    if (!existingProduct) {
      throw new NotFoundException('Product was not found.');
    }

    try {
      const product = await this.prisma.product.update({
        where: { id },
        data: {
          categoryId: dto.categoryId,
          name: dto.name,
          slug:
            dto.slug !== undefined
              ? slugifyText(dto.slug)
              : dto.name
                ? slugifyText(dto.name)
                : undefined,
          shortDescription: dto.shortDescription,
          longDescription: dto.longDescription,
          price:
            dto.price !== undefined ? new Prisma.Decimal(dto.price) : undefined,
          stockQuantity: dto.stockQuantity,
        },
        include: productWithRelationsInclude,
      });

      return serializeProduct(product);
    } catch (error) {
      rethrowPrismaError(error, {
        conflict: 'Product slug must be unique.',
        foreignKey: 'Category was not found.',
        notFound: 'Product was not found.',
      });
    }
  }

  async remove(id: string) {
    try {
      await this.prisma.product.delete({
        where: { id },
      });
    } catch (error) {
      rethrowPrismaError(error, {
        notFound: 'Product was not found.',
      });
    }

    return { success: true };
  }

  private buildOrderBy(sort?: string): Prisma.ProductOrderByWithRelationInput[] {
    if (!sort) {
      return [{ createdAt: 'desc' }];
    }

    const [field, direction] = sort.split(':');
    const normalizedDirection =
      direction?.toLowerCase() === 'asc'
        ? 'asc'
        : direction?.toLowerCase() === 'desc'
          ? 'desc'
          : undefined;

    if (!normalizedDirection) {
      throw new BadRequestException('Invalid sort direction.');
    }

    if (field === 'price') {
      return [{ price: normalizedDirection }];
    }

    if (field === 'rating') {
      return [{ averageRating: normalizedDirection }];
    }

    if (field === 'created_at' || field === 'createdAt') {
      return [{ createdAt: normalizedDirection }];
    }

    throw new BadRequestException('Invalid sort field.');
  }
}
