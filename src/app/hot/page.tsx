import React from 'react';
import { getProducts } from '@/lib/db';
import HomePageView from '@/components/HomePageView';
import { Product } from '@/types';

export const revalidate = 0;

export default async function HotThemePage() {
  let allProducts: Product[] = [];
  try {
    allProducts = await getProducts();
  } catch (e) {
    console.error('Error loading products for /hot theme:', e);
  }

  return <HomePageView allProducts={allProducts} forcedTheme="hot" />;
}
