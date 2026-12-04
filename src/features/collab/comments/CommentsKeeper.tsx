import { useEffect } from "react";
import { CommentChoiceMenu } from "./CommentChoice";
import { startComments } from "./comments-store";

export function CommentsKeeper() {
  useEffect(() => startComments(), []);
  return <CommentChoiceMenu />;
}
