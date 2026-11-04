/**
 * Word lists route — MY-DICTIONARY (2026-11-04): "Từ điển của
 * tôi". Base: /api/word-lists — mọi endpoint qua
 * authenticateProfile (tính năng cá nhân, yêu cầu tài khoản),
 * danh tính chỉ lấy từ token phía server (req.profileId).
 *
 *   GET    /api/word-lists                          — danh sách của tôi
 *   POST   /api/word-lists                          — tạo danh sách
 *   PATCH  /api/word-lists/:id                      — đổi tên
 *   DELETE /api/word-lists/:id                      — xoá danh sách
 *   GET    /api/word-lists/:id/words                — từ trong danh sách (keyset)
 *   POST   /api/word-lists/:id/words                — thêm một từ (→ headword)
 *   POST   /api/word-lists/:id/words/from-filter    — thêm cả tập đã lọc (lọc browse)
 *   DELETE /api/word-lists/:id/words/:word          — gỡ một từ
 * Logic nằm ở services/wordLists.ts (trả { status, body } như
 * tiền lệ vocab); route chỉ chuyển tiếp.
 */

import { Router, Request, Response } from 'express';
import { authenticateProfile } from '../middleware/auth';
import {
  listLists,
  createList,
  renameList,
  deleteList,
  listWords,
  addWord,
  addWordsFromFilter,
  removeWord,
} from '../services/wordLists';

const router = Router();

router.get('/', authenticateProfile, async (req: Request, res: Response) => {
  const result = await listLists(req.profileId!);
  res.status(result.status).json(result.body);
});

router.post('/', authenticateProfile, async (req: Request, res: Response) => {
  const result = await createList(req.profileId!, req.body);
  res.status(result.status).json(result.body);
});

router.patch('/:id', authenticateProfile, async (req: Request, res: Response) => {
  const result = await renameList(req.profileId!, req.params.id as string, req.body);
  res.status(result.status).json(result.body);
});

router.delete('/:id', authenticateProfile, async (req: Request, res: Response) => {
  const result = await deleteList(req.profileId!, req.params.id as string);
  res.status(result.status).json(result.body);
});

router.get('/:id/words', authenticateProfile, async (req: Request, res: Response) => {
  const result = await listWords(req.profileId!, req.params.id as string, req.query);
  res.status(result.status).json(result.body);
});

router.post('/:id/words', authenticateProfile, async (req: Request, res: Response) => {
  const result = await addWord(req.profileId!, req.params.id as string, req.body);
  res.status(result.status).json(result.body);
});

router.post(
  '/:id/words/from-filter',
  authenticateProfile,
  async (req: Request, res: Response) => {
    const result = await addWordsFromFilter(
      req.profileId!,
      req.params.id as string,
      req.body,
    );
    res.status(result.status).json(result.body);
  },
);

router.delete(
  '/:id/words/:word',
  authenticateProfile,
  async (req: Request, res: Response) => {
    const result = await removeWord(
      req.profileId!,
      req.params.id as string,
      req.params.word as string,
    );
    res.status(result.status).json(result.body);
  },
);

export default router;
