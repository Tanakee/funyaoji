import type { ReactNode } from "react";
import type { Joint } from "../shared/messages.ts";
import { UncleFigure } from "../shared/uncle-figure/UncleFigure.tsx";

export function Waiting({
  title,
  joint,
  children,
}: {
  title: string;
  joint?: Joint;
  children?: ReactNode;
}) {
  return (
    <div className="waiting phone-content">
      <div className="waiting-figure">
        <UncleFigure pose="hanging" rig={joint ? "none" : "tied"} highlight={joint} swing />
      </div>
      <h1 className="waiting-title">{title}</h1>
      {children}
    </div>
  );
}

export function Notice({
  title,
  reason,
  next,
  figure = "cut",
  children,
}: {
  title: string;
  reason?: string;
  next?: string;
  figure?: "cut" | "wave";
  children?: ReactNode;
}) {
  return (
    <div className="notice" role="alert">
      <div className="notice-figure">
        {figure === "wave" ? (
          <UncleFigure pose="wave" />
        ) : (
          <UncleFigure pose="sitting" face="fell" rig="cut" />
        )}
      </div>
      <h1 className="notice-title">{title}</h1>
      {reason !== undefined ? <p className="notice-reason">{reason}</p> : null}
      {next !== undefined ? <p className="notice-next">{next}</p> : null}
      {children}
    </div>
  );
}
