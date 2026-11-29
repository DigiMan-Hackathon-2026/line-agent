import { notFound } from "next/navigation";
import { drugDetailLiffId } from "../../../modules/ansim/drug-info";
import { MaskEditor } from "./mask-editor";

export const metadata = { title: "個人情報を隠す · 개인정보 가리기" };

export default function MaskPage() {
  const liffId = drugDetailLiffId(process.env.ANSIM_MASK_LIFF_URL);
  if (!liffId && process.env.NODE_ENV === "production" && process.env.APP_ENV !== "local") notFound();
  return <MaskEditor liffId={liffId} />;
}
