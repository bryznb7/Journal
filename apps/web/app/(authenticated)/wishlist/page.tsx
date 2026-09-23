import { Suspense } from "react";
import { WishlistPage } from "../../../features/wishlist/wishlist-page";

export default function WishlistRoute() {
  return <Suspense fallback={<p role="status">Loading wishlist…</p>}><WishlistPage /></Suspense>;
}
