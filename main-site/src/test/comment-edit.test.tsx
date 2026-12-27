import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { CommentThread } from '@/components/interactions/CommentThread';
import type { CommentNode } from '@/lib/interactions/interaction-types';
import type { UseCommentsResult } from '@/hooks/use-comments';

/**
 * Editing a comment starts from the comment.
 *
 * The edit box opened empty: the member pressed the pencil, their words vanished
 * from the field, and saving wrote whatever they typed over the top. There was no
 * error and nothing to recover — the content was simply gone.
 *
 * What is held here is that the box opens with the words that are already there,
 * that the box keeps the picture the comment carries (editing the text must not
 * drop it), and that saving sends the sentence the member finished with.
 */

const toast = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn() }));
vi.mock('sonner', () => ({ toast }));

const threadState = vi.hoisted(() => ({ current: null as UseCommentsResult | null }));

vi.mock('@/hooks/use-comments', () => ({
  useComments: () => threadState.current,
}));

vi.mock('@/store/auth-store', () => {
  const state = { user: { uid: 'ada' }, isSignedIn: true };
  const useAuthStore = Object.assign(
    (selector: (value: typeof state) => unknown) => selector(state),
    { getState: () => state },
  );
  return { useAuthStore, selectIsSignedIn: (value: typeof state) => value.isSignedIn };
});

const EXISTING = 'The crack runs down the left side, and the hinge is loose.';

beforeAll(() => {
  // jsdom does not implement the browser scrolling API used by permalinks.
  Element.prototype.scrollIntoView = vi.fn();
});

function node(overrides: Partial<CommentNode> = {}): CommentNode {
  return {
    id: 'c-1',
    postId: 'post-1',
    parentId: null,
    rootId: null,
    depth: 0,
    body: EXISTING,
    image: null,
    likes: 0,
    replies: 0,
    isAnswer: false,
    createdAt: new Date().toISOString(),
    editedAt: null,
    author: {
      uid: 'ada',
      username: 'ada',
      displayName: 'Ada First',
      avatarUrl: '',
      verifiedUntil: null,
    },
    liked: false,
    children: [],
    ...overrides,
  };
}

const edit = vi.fn<(id: string, body: string) => Promise<void>>();

beforeEach(() => {
  vi.clearAllMocks();
  edit.mockResolvedValue(undefined);
  threadState.current = {
    tree: [node()],
    total: 1,
    isLoading: false,
    isError: false,
    add: vi.fn(),
    edit,
    remove: vi.fn(),
    like: vi.fn(),
    react: vi.fn(),
    accept: vi.fn(),
    isPosting: false,
  };
});

interface ThreadOptions {
  allowComments?: boolean;
  focusCommentId?: string;
}

function threadElement({ allowComments = true, focusCommentId }: ThreadOptions = {}) {
  return (
    <MemoryRouter>
      <CommentThread
        postId="post-1"
        postAuthorUid="ada"
        isQuestion={false}
        allowComments={allowComments}
        focusCommentId={focusCommentId}
      />
    </MemoryRouter>
  );
}

function renderThread(options: ThreadOptions = {}) {
  return render(threadElement(options));
}

describe('editing a comment', () => {
  it('opens with the comment already in the box', async () => {
    const user = userEvent.setup();
    renderThread();

    // The body renders through the markdown pipeline, which arrives
    // asynchronously — the words are found once the HTML is on screen.
    expect(await screen.findByText(EXISTING)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Edit/i }));

    const box = await screen.findByRole('textbox', { name: /Edit your comment/i });
    expect(box).toHaveValue(EXISTING);
  });

  it('saves the words the member finished with, not an empty box', async () => {
    const user = userEvent.setup();
    renderThread();

    await user.click(screen.getByRole('button', { name: /Edit/i }));
    const box = await screen.findByRole('textbox', { name: /Edit your comment/i });
    await user.clear(box);
    await user.type(box, 'The hinge is fine; it is the seal that has gone.');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => {
      expect(edit).toHaveBeenCalledTimes(1);
    });
    expect(edit).toHaveBeenCalledWith('c-1', 'The hinge is fine; it is the seal that has gone.');
  });

  it('keeps the picture the comment already carries', async () => {
    const currentThread = threadState.current;
    if (currentThread === null) throw new Error('Comment thread fixture was not initialized');
    threadState.current = {
      ...currentThread,
      tree: [
        node({
          image: {
            url: 'https://i.ibb.co/ada111/crack.jpg',
            thumbUrl: 'https://i.ibb.co/ada111/crack-medium.jpg',
            alt: 'The crack runs down the left side of the screen',
            width: 1200,
            height: 900,
          },
        }),
      ],
    };
    const user = userEvent.setup();
    renderThread();

    await user.click(screen.getByRole('button', { name: /Edit/i }));
    await screen.findByRole('textbox', { name: /Edit your comment/i });

    // Cancelling brings the comment back with its picture still attached: the
    // edit only ever changed the words.
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(
      await screen.findByRole('img', { name: 'The crack runs down the left side of the screen' }),
    ).toBeInTheDocument();
  });
});

describe('a discussion whose comments close', () => {
  it('closes an open reply composer without hiding the permalink', async () => {
    const user = userEvent.setup();
    const view = renderThread({ focusCommentId: 'c-1' });

    await user.click(screen.getByRole('button', { name: 'Reply' }));
    expect(await screen.findByRole('textbox', { name: 'Write a reply' })).toBeInTheDocument();

    view.rerender(threadElement({ allowComments: false, focusCommentId: 'c-1' }));

    await waitFor(() => {
      expect(screen.queryByRole('textbox', { name: 'Write a reply' })).not.toBeInTheDocument();
    });
    expect(screen.getByText('Comments are closed on this post.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Reply' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Edit/i })).toBeInTheDocument();
  });

  it('keeps an existing edit composer available, matching the database policy', async () => {
    const user = userEvent.setup();
    const view = renderThread({ focusCommentId: 'c-1' });

    await user.click(screen.getByRole('button', { name: /Edit/i }));
    expect(await screen.findByRole('textbox', { name: 'Edit your comment' })).toHaveValue(EXISTING);

    view.rerender(threadElement({ allowComments: false, focusCommentId: 'c-1' }));

    expect(screen.getByRole('textbox', { name: 'Edit your comment' })).toHaveValue(EXISTING);
    expect(screen.queryByRole('textbox', { name: 'Write a reply' })).not.toBeInTheDocument();
  });
});

describe('a thread that speaks markdown', () => {
  it('renders a comment with its formatting instead of the raw syntax', async () => {
    const currentThread = threadState.current;
    if (currentThread === null) throw new Error('Comment thread fixture was not initialized');
    threadState.current = {
      ...currentThread,
      tree: [node({ body: 'Use `code` and **strength** in the same line.' })],
    };
    renderThread();

    expect(await screen.findByText('code', { selector: 'code' })).toBeInTheDocument();
    expect(await screen.findByText('strength', { selector: 'strong' })).toBeInTheDocument();
    // The markdown source itself never reaches the reader.
    expect(screen.queryByText(/\*\*strength\*\*/)).not.toBeInTheDocument();
  });

  it('gives the composer the same formatting toolbar posts have', () => {
    renderThread();
    expect(screen.getByRole('toolbar', { name: 'Formatting' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Preview' })).toBeInTheDocument();
  });
});
