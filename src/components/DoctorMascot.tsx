import type { HTMLAttributes } from "react";

export type DoctorMascotExpression =
  "welcome" | "thinking" | "listening" | "explaining" | "working" | "success" | "error";

export type DoctorMascotSticker =
  "pointing" | "thinking" | "cheering" | "success" | "consulting" | "wink" | "calm";

const STICKER_IMAGES: Record<DoctorMascotSticker, string> = {
  pointing: "/mascot-stickers/pointing.png",
  thinking: "/mascot-stickers/thinking.png",
  cheering: "/mascot-stickers/cheering.png",
  success: "/mascot-stickers/success.png",
  consulting: "/mascot-stickers/consulting.png",
  wink: "/mascot-stickers/wink.png",
  calm: "/mascot-stickers/calm.png",
};

const EXPRESSION_STICKERS: Record<DoctorMascotExpression, DoctorMascotSticker> = {
  welcome: "pointing",
  thinking: "thinking",
  listening: "calm",
  explaining: "consulting",
  working: "consulting",
  success: "success",
  error: "thinking",
};

type DoctorMascotProps = HTMLAttributes<HTMLDivElement> & {
  expression?: DoctorMascotExpression;
  sticker?: DoctorMascotSticker;
};

export function DoctorMascot({
  expression = "welcome",
  sticker,
  className,
  ...props
}: DoctorMascotProps) {
  const image = STICKER_IMAGES[sticker ?? EXPRESSION_STICKERS[expression]];

  return (
    <div
      className={`doctor-mascot doctor-mascot-${expression}${className ? ` ${className}` : ""}`}
      role="img"
      aria-label={`Assistente virtual com expressão ${expression}`}
      {...props}
    >
      <img src={image} alt="" draggable={false} className="doctor-mascot-image" />
      {expression === "thinking" && (
        <span className="doctor-mascot-status doctor-mascot-status-thinking" aria-hidden />
      )}
      {expression === "success" && (
        <span className="doctor-mascot-status doctor-mascot-status-success" aria-hidden />
      )}
      {expression === "error" && (
        <span className="doctor-mascot-status doctor-mascot-status-error" aria-hidden />
      )}
    </div>
  );
}
