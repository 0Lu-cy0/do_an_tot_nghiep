import { useParams } from 'react-router-dom';
import StudySession from '../components/vocab/StudySession';

/** Route /learn/session/:sessionId — bọc mỏng quanh màn phiên học. */
export default function StudySessionPage() {
  const { sessionId } = useParams<{ sessionId: string }>();
  if (!sessionId) return null;
  return <StudySession sessionId={sessionId} />;
}
