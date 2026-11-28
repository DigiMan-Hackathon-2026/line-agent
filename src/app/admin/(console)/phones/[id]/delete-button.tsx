"use client";

import { deleteTarget } from "../actions";

export function DeleteButton({ id, revision, name }: { id: string; revision: number; name: string }) {
  return (
    <form
      action={deleteTarget}
      onSubmit={(event) => {
        if (!window.confirm(`${name} 번호를 삭제할까요? 삭제하면 AI가 이 번호로 걸 수 없습니다.`)) event.preventDefault();
      }}
    >
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="revision" value={revision} />
      <button type="submit" className="admin-button admin-button-danger">삭제</button>
    </form>
  );
}
