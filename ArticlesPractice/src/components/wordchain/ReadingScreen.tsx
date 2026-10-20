/**
 * ReadingScreen — 3 sample reading passages with hoverable words
 * Spec: FR-15, Section 8.1, screen 6
 */

import HoverableText from '../dictionary/HoverableText';

const READING_PASSAGES = [
  {
    title: 'The Power of Daily Habits',
    content: `Success is not always about greatness. It is about consistency. Consistent hard work leads to success. Greatness will come. Every morning, successful people wake up early and follow a routine. They exercise, read books, and plan their day before the world wakes up. Small daily improvements lead to stunning results over time. The key is to start with tiny habits and build from there. When you commit to improving just one percent each day, the compound effect becomes remarkable. Remember that motivation gets you started, but habit keeps you going.`,
  },
  {
    title: 'Exploring the Ocean Depths',
    content: `The ocean covers more than seventy percent of the Earth surface, yet we have explored less than five percent of it. Deep beneath the waves lies a world of extraordinary creatures and landscapes that few humans have ever seen. Bioluminescent jellyfish glow in the darkness, while giant squid hunt in the twilight zone. Coral reefs, often called the rainforests of the sea, support an incredible diversity of marine life. Scientists continue to discover new species every year, reminding us how much mystery still remains in our own planet. The deep sea pressure can crush submarines, making exploration extremely challenging and expensive.`,
  },
  {
    title: 'The Future of Artificial Intelligence',
    content: `Artificial intelligence is transforming every aspect of modern life, from healthcare to transportation. Machine learning algorithms can now diagnose diseases with accuracy that rivals experienced doctors. Self driving cars use neural networks to navigate complex traffic situations. Natural language processing enables computers to understand and generate human speech with remarkable fluency. However, these advances also raise important ethical questions about privacy, employment, and the role of technology in society. As we develop more powerful systems, we must ensure they benefit everyone and reduce inequality rather than increase it.`,
  },
];

export default function ReadingScreen() {
  return (
    <div className="max-w-3xl mx-auto p-4 space-y-6">
      <div className="text-center mb-6">
        <span className="text-3xl mb-2 block">📖</span>
        <h2 className="text-xl font-bold text-white">Luyện đọc</h2>
        <p className="text-sm text-gray-400 mt-1">
          Click vào bất kỳ từ nào để tra nghĩa tiếng Việt
        </p>
      </div>

      {READING_PASSAGES.map((passage, i) => (
        <article
          key={i}
          className="bg-white/[0.03] border border-white/10 rounded-2xl p-6 space-y-3"
        >
          <h3 className="text-lg font-semibold text-emerald-400">
            {i + 1}. {passage.title}
          </h3>
          <div className="text-gray-300 leading-relaxed text-[15px]">
            <HoverableText text={passage.content} />
          </div>
        </article>
      ))}
    </div>
  );
}
