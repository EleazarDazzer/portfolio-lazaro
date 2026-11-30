(function (root) {
  root.QuizReview = {
    pending(questions, answers, marked) {
      return questions.filter((q, k) => marked.has(q.id) || (answers[k] !== null && answers[k].choice !== q.a)).map(q => q.id);
    },
    result(questions, answers) {
      const hits = questions.reduce((n, q, k) => n + (answers[k]?.choice === q.a ? 1 : 0), 0);
      const unanswered = answers.filter(a => a === null).length;
      return { hits, unanswered, answered: questions.length - unanswered, failed: questions.length - unanswered - hits, pct: Math.round(hits / questions.length * 100) };
    },
  };
})(globalThis);