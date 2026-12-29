# Set up Nowment locally

In this tutorial you start Nowment on your own Windows computer, create an account and write your first page.
Along the way you meet the parts that make up Nowment: the web app, its local inbox and the recovery key.
You need no programming experience, and nothing you do here leaves your computer.

Use a computer that does not run Nowment yet.
If it already does, `start.cmd` rebuilds and restarts that copy.

## 1. Start Docker Desktop

Nowment runs as a small group of containers, and Docker Desktop runs them.

1. Install [Docker Desktop](https://www.docker.com/products/docker-desktop/).
2. Open it, and wait until it says that the engine is running.

## 2. Start Nowment

1. Open the folder that holds your copy of this repository.
2. Double-click `start.cmd`.

A window opens and shows Docker building Nowment.
The first start takes several minutes, because everything is downloaded and built once; later starts are much shorter.
When it is ready, your browser opens <http://127.0.0.1:4318/> and shows the Nowment landing page.

If the window says that it could not start, check that Docker Desktop is running, then double-click `start.cmd` again.

## 3. Create an account

1. Choose **Create account**.
2. Enter a display name, an email address and a password of at least 12 characters.
   The address does not have to be real, because no mail leaves your computer: `me@example.com` works.
3. Tick the age checkbox and choose **Create account**.

The page now says **Check your email**.

## 4. Open your local inbox

Where did that email go?
Your copy of Nowment comes with Mailpit, an inbox that catches every message Nowment sends.

1. Open <http://127.0.0.1:8025/> in a new tab.
2. Open the message from Nowment and follow its link.
3. Type the password you just chose, and choose **Verify and sign in**.

## 5. Save your recovery key

Nowment now shows **Save your recovery key**.
Your journal is encrypted in the browser, and only your password or this key can unlock it.
Nobody can reset it for you, not even the person who runs the server.

1. Choose **Download** to save the key as a file.
2. Type the last 4 characters of the key in the field below it.
3. Choose **I saved it, continue**.

## 6. Write your first page

You are on Home, and today's page is waiting.

1. Choose **Start writing**.
2. Write a sentence or two.
3. Stop typing and watch the foot of the page: it says **Saved**.

There is no Save button to look for, because Nowment saves as you write.
Reload the page, and your words are still there.

## 7. Stop Nowment

1. Open Docker Desktop and select **Containers**.
2. Stop the group named `daybook-self`, the internal name Nowment keeps.

Your journal stays on the computer, and Nowment stays stopped, even after the computer restarts.
Double-click `start.cmd` whenever you want to go on writing; from then on, Nowment starts again by itself whenever Docker Desktop starts, until you stop it again.

## What you have done

You started every part of Nowment, created an account, received its mail, saved the key to your journal and wrote a page in it.

From here you can:

- [run the local stack](../how-to/run-the-local-stack.md) another way, such as on a different port;
- [send real email](../how-to/send-real-email-from-a-local-stack.md) instead of using the local inbox;
- [run the checks](../how-to/run-the-checks.md) before you change the code;
- read [why Nowment is built this way](../explanation/architecture.md).
