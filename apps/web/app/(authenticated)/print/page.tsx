import type { Metadata } from "next";
import { PrintPage } from "../../../features/print/print-page";
import { printTitle } from "../../../lib/print";

type Props = { searchParams: Promise<{ [key: string]: string | string[] | undefined }> };

export async function generateMetadata({ searchParams }: Props): Promise<Metadata> {
  const { from, to } = await searchParams;
  return { title: printTitle(from, to) };
}

export default async function PrintRoute({ searchParams }: Props) {
  const { from, to } = await searchParams;
  return <PrintPage from={from} to={to} />;
}
