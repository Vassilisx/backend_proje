import { Prisma } from '@prisma/client';

export const roleSummarySelect = {
  id: true,
  name: true,
} satisfies Prisma.RoleSelect;

export const publicUserSelect = {
  id: true,
  firstName: true,
  lastName: true,
  fullName: true,
  username: true,
  email: true,
  role: true,
  userRoles: {
    select: {
      role: {
        select: roleSummarySelect,
      },
    },
  },
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.UserSelect;

export type PublicUser = Prisma.UserGetPayload<{
  select: typeof publicUserSelect;
}>;

export const productWithRelationsInclude = {
  category: true,
  photos: {
    orderBy: {
      order: 'asc' as const,
    },
  },
} satisfies Prisma.ProductInclude;

export type ProductWithRelations = Prisma.ProductGetPayload<{
  include: typeof productWithRelationsInclude;
}>;

export const commentWithRelationsInclude = {
  user: {
    select: publicUserSelect,
  },
} satisfies Prisma.ProductCommentInclude;

export type CommentWithRelations = Prisma.ProductCommentGetPayload<{
  include: typeof commentWithRelationsInclude;
}>;

export const cartItemWithProductInclude = {
  product: {
    include: productWithRelationsInclude,
  },
} satisfies Prisma.CartItemInclude;

export type CartItemWithProduct = Prisma.CartItemGetPayload<{
  include: typeof cartItemWithProductInclude;
}>;

export const orderWithRelationsInclude = {
  user: {
    select: publicUserSelect,
  },
  items: {
    include: {
      product: {
        include: productWithRelationsInclude,
      },
    },
  },
} satisfies Prisma.OrderInclude;

export type OrderWithRelations = Prisma.OrderGetPayload<{
  include: typeof orderWithRelationsInclude;
}>;

export function serializeUser(user: PublicUser) {
  const roles = user.userRoles.map(({ role }) => role);

  return {
    id: user.id,
    firstName: user.firstName,
    lastName: user.lastName,
    fullName: user.fullName,
    username: user.username,
    email: user.email,
    role: roles[0]?.name ?? user.role,
    roles,
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
  };
}

export function serializeProduct(product: ProductWithRelations) {
  return {
    ...product,
    price: Number(product.price),
    averageRating: Number(product.averageRating),
  };
}

export function serializeComment(comment: CommentWithRelations) {
  return {
    ...comment,
  };
}

export function serializeCartItem(cartItem: CartItemWithProduct) {
  const product = serializeProduct(cartItem.product);

  return {
    ...cartItem,
    product,
    lineTotal: Number(product.price) * cartItem.quantity,
  };
}

export function serializeOrder(order: OrderWithRelations) {
  return {
    ...order,
    totalPrice: Number(order.totalPrice),
    items: order.items.map((item) => ({
      ...item,
      unitPrice: Number(item.unitPrice),
      lineTotal: Number(item.unitPrice) * item.quantity,
      product: serializeProduct(item.product),
    })),
  };
}
