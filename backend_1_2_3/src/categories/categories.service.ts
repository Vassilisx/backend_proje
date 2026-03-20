import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../common/prisma/prisma.service';
import { rethrowPrismaError } from '../common/utils/prisma-error.util';
import { slugifyText } from '../common/utils/slug.util';
import { CreateCategoryDto } from './dto/create-category.dto';
import { UpdateCategoryDto } from './dto/update-category.dto';

@Injectable()
export class CategoriesService {
  constructor(private readonly prisma: PrismaService) {}

  async create(dto: CreateCategoryDto) {
    const maxOrderCategory = await this.prisma.category.findFirst({
      orderBy: { order: 'desc' },
      select: { order: true },
    });

    try {
      return await this.prisma.category.create({
        data: {
          name: dto.name,
          slug: dto.slug ? slugifyText(dto.slug) : slugifyText(dto.name),
          order: dto.order ?? (maxOrderCategory?.order ?? 0) + 1,
        },
      });
    } catch (error) {
      rethrowPrismaError(error, {
        conflict: 'Category slug must be unique.',
      });
    }
  }

  findAll() {
    return this.prisma.category.findMany({
      orderBy: [{ order: 'asc' }, { createdAt: 'asc' }],
    });
  }

  async findOne(id: string) {
    const category = await this.prisma.category.findUnique({
      where: { id },
    });

    if (!category) {
      throw new NotFoundException('Category was not found.');
    }

    return category;
  }

  async update(id: string, dto: UpdateCategoryDto) {
    const existingCategory = await this.prisma.category.findUnique({
      where: { id },
    });

    if (!existingCategory) {
      throw new NotFoundException('Category was not found.');
    }

    try {
      return await this.prisma.category.update({
        where: { id },
        data: {
          name: dto.name,
          slug:
            dto.slug !== undefined
              ? slugifyText(dto.slug)
              : dto.name
                ? slugifyText(dto.name)
                : undefined,
          order: dto.order,
        },
      });
    } catch (error) {
      rethrowPrismaError(error, {
        conflict: 'Category slug must be unique.',
        notFound: 'Category was not found.',
      });
    }
  }

  async remove(id: string) {
    try {
      await this.prisma.category.delete({
        where: { id },
      });
    } catch (error) {
      rethrowPrismaError(error, {
        foreignKey: 'Cannot delete a category that still has products.',
        notFound: 'Category was not found.',
      });
    }

    return { success: true };
  }
}
