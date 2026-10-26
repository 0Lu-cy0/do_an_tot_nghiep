import { pool } from './index';
import type { PracticeData, Segment } from '../types/pipeline';
import { presignStoredAudioUrl } from '../pipeline/uploader';

/**
 * Đường dự phòng: Rewrite MinIO direct URL (http://localhost:9000/bucket/path)
 * to backend proxy URL (/api/audio/bucket/path) so frontend
 * doesn't need direct MinIO access.
 * Vai trò chính nay là URL ký sẵn (presignStoredAudioUrl) để trình duyệt
 * tải thẳng từ kho lưu trữ; hàm này chỉ còn dùng khi ký sẵn thất bại
 * (trả null) — route /api/audio/* vẫn sống làm dự phòng.
 */
function toProxyUrl(minioUrl: string | null | undefined): string {
  if (!minioUrl) return '';
  // Match http(s)://host:port/bucket/path pattern
  const match = minioUrl.match(/^https?:\/\/[^/]+(\/.*)/);
  if (match) {
    return `/api/audio${match[1]}`;
  }
  return minioUrl;
}

export interface ArticleListItem {
  id: string;
  title: string;
  created_at: string;
  segment_count: number;
  duration_seconds: number | null;
}

function extractWords(text: string): { word: string; position: number }[] {
  if (!text) return [];
  // Split by whitespace and remove punctuation, keeping only letters, numbers, and hyphens/apostrophes
  const rawWords = text.split(/\s+/);
  const result: { word: string; position: number }[] = [];
  rawWords.forEach((raw, idx) => {
    // Clean punctuation from beginning and end of word, keep letters and digits
    const word = raw.toLowerCase().replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, '');
    if (word.length > 0 && word.length <= 64) {
      result.push({ word, position: idx });
    }
  });
  return result;
}

export async function saveArticle(data: PracticeData, profileId: string): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // Insert article with profile_id
    await client.query(
      `INSERT INTO practice_articles (id, title, audio_url, profile_id) VALUES ($1, $2, $3, $4)`,
      [data.id, data.title, data.audioUrl, profileId],
    );

    // Insert segments and index segment words
    for (let i = 0; i < data.segments.length; i++) {
      const seg = data.segments[i];
      await client.query(
        `INSERT INTO segments (id, article_id, start_time, end_time, text, translation, audio_clip_url, sort_order)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [seg.id, data.id, seg.startTime, seg.endTime, seg.text, seg.translation, seg.audioClipUrl, i],
      );

      // Tokenize text and save words to index
      const words = extractWords(seg.text);
      for (const w of words) {
        await client.query(
          `INSERT INTO segment_words (segment_id, word, position, is_keyword)
           VALUES ($1, $2, $3, $4)
           ON CONFLICT (segment_id, word, position) DO NOTHING`,
          [seg.id, w.word, w.position, false]
        );
      }
    }

    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

export async function listArticles(): Promise<ArticleListItem[]> {
  const result = await pool.query(
    `SELECT
       pa.id,
       pa.title,
       pa.created_at,
       COUNT(s.id)::int AS segment_count,
       MAX(s.end_time) AS duration_seconds
     FROM practice_articles pa
     LEFT JOIN segments s ON s.article_id = pa.id
     GROUP BY pa.id
     ORDER BY pa.created_at DESC`,
  );

  return result.rows;
}

export async function getArticle(articleId: string): Promise<PracticeData | null> {
  // Get article
  const articleResult = await pool.query(
    `SELECT id, title, audio_url FROM practice_articles WHERE id = $1`,
    [articleId],
  );
  if (articleResult.rows.length === 0) return null;

  const article = articleResult.rows[0];

  // Get segments ordered by sort_order
  const segResult = await pool.query(
    `SELECT id, start_time, end_time, text, translation, audio_clip_url
     FROM segments WHERE article_id = $1 ORDER BY sort_order`,
    [articleId],
  );

  // Ưu tiên URL ký sẵn để trình duyệt tải thẳng từ kho lưu trữ;
  // ký sẵn trả null (URL rác/bucket lệch/SDK lỗi) thì rơi về proxy.
  // URL rỗng giữ nguyên '' — không ký, không rewrite.
  const resolveAudioUrl = async (
    storedUrl: string | null | undefined,
  ): Promise<string> => {
    if (!storedUrl) return '';
    return (await presignStoredAudioUrl(storedUrl)) ?? toProxyUrl(storedUrl);
  };

  const segments: Segment[] = await Promise.all(
    segResult.rows.map(async (row) => ({
      id: row.id,
      startTime: row.start_time,
      endTime: row.end_time,
      text: row.text,
      translation: row.translation,
      audioClipUrl: await resolveAudioUrl(row.audio_clip_url),
    })),
  );

  return {
    id: article.id,
    title: article.title,
    audioUrl: await resolveAudioUrl(article.audio_url),
    segments,
  };
}

export async function deleteArticle(articleId: string): Promise<string | null> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('DELETE FROM segments WHERE article_id = $1', [articleId]);
    const result = await client.query(
      'DELETE FROM practice_articles WHERE id = $1 RETURNING id',
      [articleId],
    );
    await client.query('COMMIT');
    if (result.rows.length > 0) {
      return result.rows[0].id;
    }
    return null;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}
