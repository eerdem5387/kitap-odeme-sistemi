import { redirect } from 'next/navigation'
import { SHOPPING_ENABLED } from '@/lib/shop-status'

export default function ShoppingLayout({ children }: { children: React.ReactNode }) {
  if (!SHOPPING_ENABLED) redirect('/products')
  return children
}
